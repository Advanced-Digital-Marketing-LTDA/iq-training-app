import { and, eq, gt, lte, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Database, Transaction } from '../db/client.js';
import { sessions, users } from '../db/schema.js';
import { hashPassword, isPassword, isTooLong } from './password.js';
import { hashToken, newToken } from './token.js';

/** Somewhat longer than the first 12 weeks of the program. After that, people sign in again. */
const LASTS = sql`now() + interval '90 days'`;

export interface User {
  id: string;
  email: string;
}

/** A user as the app knows them. Only an email address leads to an account, so a user without one is a fault in the data. */
export function withEmail({ id, email }: { id: string; email: string | null }): User {
  if (email === null) throw new Error(`User ${id} has no email address`);
  return { id, email };
}

/** What the user's browser gets to stay signed in. */
export interface Session {
  token: string;
  expiresAt: Date;
}

/** Signs this browser in, and clears away the user's expired sessions. */
export async function startSession(db: Database | Transaction, logger: Logger, userId: string): Promise<Session> {
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lte(sessions.expiresAt, sql`now()`)));
  const token = newToken();
  const [row] = await db
    .insert(sessions)
    .values({ tokenHash: hashToken(token), userId, expiresAt: LASTS })
    .returning();
  logger.debug({ userId }, 'Session started');
  return { token, expiresAt: row!.expiresAt };
}

/** Compared with when there is no password, so that how long a refusal takes doesn't tell whether an address has an account. */
const nobodysHash = hashPassword(newToken());

/** Starts a session when the email address and password belong together, and gives null when they don't. */
export async function signIn(db: Database, logger: Logger, email: string, password: string): Promise<Session | null> {
  const [user] = await db.select().from(users).where(eq(users.email, email));
  const passwordHash = user?.passwordHash;
  const refuse = (details: { isTooLong: boolean; isReplaced: boolean }) => {
    logger.warn({ userId: user?.id, isInvited: user !== undefined, hasChosen: Boolean(passwordHash), ...details }, 'Sign-in refused');
    return null;
  };
  if (isTooLong(password)) return refuse({ isTooLong: true, isReplaced: false });
  const matches = await isPassword(password, passwordHash ?? (await nobodysHash)).catch((err: unknown) => {
    logger.error({ err, userId: user?.id }, 'Password could not be checked');
    throw err;
  });
  if (!passwordHash || !matches) return refuse({ isTooLong: false, isReplaced: false });
  return db.transaction(async tx => {
    // Checking takes a while. If a new password was chosen meanwhile, this one must not start a session that outlives it.
    const [current] = await tx.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).for('update');
    return current?.passwordHash === passwordHash ? startSession(tx, logger, user.id) : refuse({ isTooLong: false, isReplaced: true });
  });
}

/** Whose session the token is, or null when it has ended. */
export async function sessionUser(db: Database, token: string): Promise<User | null> {
  const [user] = await db
    .select({ id: users.id, email: users.email })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, sql`now()`)));
  return user ? withEmail(user) : null;
}

export async function endSession(db: Database, logger: Logger, token: string): Promise<void> {
  const [ended] = await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).returning();
  logger.debug({ userId: ended?.userId }, 'Session ended');
}
