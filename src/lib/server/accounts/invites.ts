import { and, eq, gt, inArray, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import { passwordLinks, sessions, users } from '../db/schema.js';
import { hashPassword } from './password.js';
import { type Session, startSession, type User } from './sessions.js';
import { hashToken, newToken } from './token.js';

const LASTS = sql`now() + interval '7 days'`;

/** An email address the way accounts are stored. */
export const emailAddress = z.string().trim().toLowerCase().pipe(z.email());

/**
 * A link for choosing a password, for a new person or one who forgot theirs. It works once, for seven days, and ends
 * any earlier link. Whoever has it can get into the account, so it is returned to be handed over and never logged.
 */
export async function invite(db: Database, logger: Logger, origin: string, address: string): Promise<string> {
  const parsed = emailAddress.safeParse(address);
  if (!parsed.success) throw new Error(`"${address}" is not an email address`);
  const email = parsed.data;
  const token = newToken();
  await db.transaction(async tx => {
    // Changes nothing in an account that exists, but returns it.
    const [user] = await tx.insert(users).values({ email }).onConflictDoUpdate({ target: users.email, set: { email } }).returning();
    const link = { tokenHash: hashToken(token), expiresAt: LASTS };
    await tx
      .insert(passwordLinks)
      .values({ userId: user!.id, ...link })
      .onConflictDoUpdate({ target: passwordLinks.userId, set: link });
    logger.info({ userId: user!.id, hasChosen: user!.passwordHash !== null }, 'Password link made');
  });
  const url = new URL('/set-password', origin);
  url.searchParams.set('token', token);
  return url.href;
}

const isLink = (token: string) => and(eq(passwordLinks.tokenHash, hashToken(token)), gt(passwordLinks.expiresAt, sql`now()`));

/** Whose password the link is for, or null when it has expired or was used. */
export async function linkOwner(db: Database, token: string): Promise<User | null> {
  const [user] = await db.select({ id: users.id, email: users.email }).from(passwordLinks).innerJoin(users, eq(users.id, passwordLinks.userId)).where(isLink(token));
  return user ? { id: user.id, email: user.email! } : null;
}

/** Uses the link up: sets the password, signs every browser out and this one in. Gives null when the link has expired or was used. */
export async function choosePassword(db: Database, logger: Logger, token: string, password: string): Promise<Session | null> {
  const passwordHash = await hashPassword(password);
  return db.transaction(async tx => {
    // The user's row is locked before the link, in the same order as when a link is made, so that the two never wait for each other.
    await tx.select().from(users).where(inArray(users.id, tx.select({ userId: passwordLinks.userId }).from(passwordLinks).where(isLink(token)))).for('update');
    const [link] = await tx.delete(passwordLinks).where(isLink(token)).returning();
    if (!link) {
      logger.warn('Password link refused');
      return null;
    }
    const { userId } = link;
    await tx.update(users).set({ passwordHash }).where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    logger.info({ userId }, 'Password chosen');
    return startSession(tx, logger, userId);
  });
}
