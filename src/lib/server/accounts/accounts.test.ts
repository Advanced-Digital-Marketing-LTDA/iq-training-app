import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { passwordLinks, sessions, users } from '../db/schema.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { choosePassword, invite, linkOwner } from './invites.js';
import { hashPassword } from './password.js';
import { endSession, sessionUser, signIn, startSession } from './sessions.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

const ORIGIN = 'https://iq.example.com';
const PASSWORD = 'a long enough password';
const newEmail = () => `${randomUUID()}@example.com`;
const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
const inviteToken = async (email: string) => tokenOf(await invite(db, log, ORIGIN, email));
const account = async (email: string) => (await db.select().from(users).where(eq(users.email, email)))[0]!;

/** A new user with a password, and the token of their first session. */
async function newUser() {
  const email = newEmail();
  const { token } = (await choosePassword(db, log, await inviteToken(email), PASSWORD))!;
  return { email, id: (await account(email)).id, token };
}

const lastLine = () => logs.lines().at(-1);

describe('an invite link', () => {
  it('leads to the page for choosing a password, and belongs to the invited person', async () => {
    const email = newEmail();
    const link = new URL(await invite(db, log, ORIGIN, email));
    expect(`${link.origin}${link.pathname}`).toBe('https://iq.example.com/set-password');
    expect(await linkOwner(db, tokenOf(link.href))).toEqual({ id: (await account(email)).id, email });
    expect((await account(email)).passwordHash).toBeNull();
  });

  it('is for one account per address, however the address is written', async () => {
    const email = newEmail();
    await invite(db, log, ORIGIN, email);
    await invite(db, log, ORIGIN, `  ${email.toUpperCase()} `);
    expect(await db.$count(users, eq(users.email, email))).toBe(1);
  });

  it.each(['', 'nobody', 'a@b', 'two@example.com, three@example.com'])('is refused for "%s", which is not an address', async bad => {
    await expect(invite(db, log, ORIGIN, bad)).rejects.toThrow('is not an email address');
  });

  it('ends the link before it', async () => {
    const email = newEmail();
    const [first, second] = [await inviteToken(email), await inviteToken(email)];
    expect(await linkOwner(db, first)).toBeNull();
    expect(await linkOwner(db, second)).toMatchObject({ email });
  });

  it('lasts seven days', async () => {
    const token = await inviteToken(newEmail());
    const { id } = (await linkOwner(db, token))!;
    const [{ left } = { left: 0 }] = await db.select({ left: sql<number>`extract(epoch from ${passwordLinks.expiresAt} - now())::float8` }).from(passwordLinks).where(eq(passwordLinks.userId, id));
    expect(left).toBeGreaterThan(7 * 86_400 - 60);
    expect(left).toBeLessThanOrEqual(7 * 86_400);
    await db.update(passwordLinks).set({ expiresAt: sql`now()` }).where(eq(passwordLinks.userId, id));
    expect(await linkOwner(db, token)).toBeNull();
    expect(await choosePassword(db, log, token, PASSWORD)).toBeNull();
    expect((await db.select().from(users).where(eq(users.id, id)))[0]!.passwordHash).toBeNull();
  });

  it('is never written to the log or the database as it is', async () => {
    const email = newEmail();
    const token = await inviteToken(email);
    const { id } = await account(email);
    const [stored] = await db.select().from(passwordLinks).where(eq(passwordLinks.userId, id));
    expect(JSON.stringify(stored)).not.toContain(token);
    await choosePassword(db, log, token, PASSWORD);
    expect(logs.raw()).not.toContain(token);
    expect(logs.lines().filter(line => line.userId === id).map(({ msg }) => msg)).toEqual(['Password link made', 'Password chosen', 'Session started']);
  });
});

describe('choosing a password', () => {
  it('works once per link, and signs the user in', async () => {
    const email = newEmail();
    const token = await inviteToken(email);
    const session = await choosePassword(db, log, token, PASSWORD);
    expect(await sessionUser(db, session!.token)).toEqual({ id: (await account(email)).id, email });
    expect(await signIn(db, log, email, PASSWORD)).not.toBeNull();
    expect(await choosePassword(db, log, token, 'another long password')).toBeNull();
    expect(lastLine()).toMatchObject({ level: 40, msg: 'Password link refused' });
    expect(await signIn(db, log, email, 'another long password')).toBeNull();
  });

  it('happens once when the same link is sent twice at the same time', async () => {
    const token = await inviteToken(newEmail());
    const results = await Promise.all([choosePassword(db, log, token, PASSWORD), choosePassword(db, log, token, PASSWORD)]);
    expect(results.filter(result => result !== null)).toHaveLength(1);
  });

  it('replaces a forgotten password and signs every browser out', async () => {
    const { email, token } = await newUser();
    const bystander = await newUser();
    const link = await inviteToken(email);
    expect(await sessionUser(db, token)).not.toBeNull();
    expect(await signIn(db, log, email, PASSWORD)).not.toBeNull();
    await choosePassword(db, log, link, 'a new and longer password');
    expect(await sessionUser(db, token)).toBeNull();
    expect(await sessionUser(db, bystander.token)).not.toBeNull();
    expect(await signIn(db, log, email, PASSWORD)).toBeNull();
    expect(await signIn(db, log, email, 'a new and longer password')).not.toBeNull();
  });
});

/** Holds the user's row as a password change or a new link does, until `sent` waits for it; then `finish` runs and the hold ends. */
async function whileHeld<T>(id: string, sent: () => Promise<T>, finish: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<unknown>): Promise<T> {
  const { result } = await db.transaction(async tx => {
    await tx.select().from(users).where(eq(users.id, id)).for('update');
    const result = sent();
    result.catch(() => {});
    await untilWaiting(tx, 'select%from "users"%for update');
    await finish(tx);
    return { result };
  });
  return result;
}

describe('at the same moment', () => {
  it('the old password starts no session once a new one is chosen', async () => {
    const { email, id } = await newUser();
    const session = await whileHeld(id, () => signIn(db, log, email, PASSWORD), async tx => {
      await tx.update(users).set({ passwordHash: await hashPassword('a new and longer password') }).where(eq(users.id, id));
      await tx.delete(sessions).where(eq(sessions.userId, id));
    });
    expect(session).toBeNull();
    expect(await db.$count(sessions, eq(sessions.userId, id))).toBe(0);
    expect(lastLine()).toMatchObject({ level: 40, userId: id, isTooLong: false, isReplaced: true, msg: 'Sign-in refused' });
  });

  it('a deleted user gets no session', async () => {
    const { email, id } = await newUser();
    expect(await whileHeld(id, () => signIn(db, log, email, PASSWORD), tx => tx.delete(users).where(eq(users.id, id)))).toBeNull();
  });

  it('a new link ends the one that is being used', async () => {
    const email = newEmail();
    const token = await inviteToken(email);
    const { id } = await account(email);
    const session = await whileHeld(id, () => choosePassword(db, log, token, PASSWORD), tx => tx.update(passwordLinks).set({ tokenHash: 'of the new link' }).where(eq(passwordLinks.userId, id)));
    expect(session).toBeNull();
    expect((await account(email)).passwordHash).toBeNull();
  });
});

describe('signing in', () => {
  it('writes neither passwords nor session tokens to the log', async () => {
    const { email, token } = await newUser();
    const second = (await signIn(db, log, email, PASSWORD))!;
    await signIn(db, log, email, 'some wrong password');
    await endSession(db, log, token);
    for (const secret of [PASSWORD, 'some wrong password', token, second.token]) expect(logs.raw()).not.toContain(secret);
  });

  it('is refused for a password longer than any account has, without hashing it', async () => {
    const { email, id } = await newUser();
    expect(await signIn(db, log, email, 'x'.repeat(1001))).toBeNull();
    expect(lastLine()).toMatchObject({ level: 40, userId: id, isTooLong: true, msg: 'Sign-in refused' });
    expect(await signIn(db, log, email, 'x'.repeat(1000))).toBeNull();
    expect(lastLine()).toMatchObject({ isTooLong: false, isReplaced: false });
  });

  it('fails loudly when the stored hash can’t be read, and says whose it is', async () => {
    const { email, id } = await newUser();
    await db.update(users).set({ passwordHash: 'garbled' }).where(eq(users.id, id));
    await expect(signIn(db, log, email, PASSWORD)).rejects.toThrow('The stored password hash can’t be read');
    expect(lastLine()).toMatchObject({ level: 50, userId: id, msg: 'Password could not be checked' });
  });

  it('starts a session of 90 days for the right password', async () => {
    const { email, id } = await newUser();
    const session = (await signIn(db, log, email, PASSWORD))!;
    expect(await sessionUser(db, session.token)).toEqual({ id, email });
    const days = (session.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
    expect(lastLine()).toMatchObject({ level: 20, userId: id, msg: 'Session started' });
  });

  it('is refused for a wrong password, an unknown address and an account without a password, each logged', async () => {
    const { email, id } = await newUser();
    const invited = newEmail();
    await invite(db, log, ORIGIN, invited);
    for (const [address, userId] of [[email, id], [newEmail(), undefined], [invited, (await account(invited)).id]] as const) {
      expect(await signIn(db, log, address, 'the wrong password')).toBeNull();
      const line = lastLine()!;
      expect(line).toMatchObject({ level: 40, msg: 'Sign-in refused' });
      expect(line.userId).toBe(userId);
    }
  });

  it('takes as long for an unknown address, or one that was only invited, as for a wrong password', async () => {
    const { email } = await newUser();
    const invited = newEmail();
    await invite(db, log, ORIGIN, invited);
    // The fastest of several tries, taken in turns, since other work on the machine can only make a try slower.
    const fastest = new Map([email, newEmail(), invited].map(address => [address, Number.POSITIVE_INFINITY]));
    for (let i = 0; i < 6; i++) {
      for (const [address, best] of fastest) {
        const started = performance.now();
        await signIn(db, log, address, 'the wrong password');
        fastest.set(address, Math.min(best, performance.now() - started));
      }
    }
    const [usual, ...others] = fastest.values();
    for (const other of others) expect(other / usual!).toBeGreaterThan(0.5);
  });

  it('clears away the sessions of this user that have expired', async () => {
    const { email, id } = await newUser();
    await db.update(sessions).set({ expiresAt: sql`now()` }).where(eq(sessions.userId, id));
    const other = await newUser();
    await db.update(sessions).set({ expiresAt: sql`now()` }).where(eq(sessions.userId, other.id));
    await signIn(db, log, email, PASSWORD);
    expect(await db.$count(sessions, eq(sessions.userId, id))).toBe(1);
    expect(await db.$count(sessions, eq(sessions.userId, other.id))).toBe(1);
  });
});

describe('a session', () => {
  it('ends when it expires', async () => {
    const { id, token } = await newUser();
    await db.update(sessions).set({ expiresAt: sql`now()` }).where(eq(sessions.userId, id));
    expect(await sessionUser(db, token)).toBeNull();
  });

  it('ends on signing out, and only that one', async () => {
    const { email, id, token } = await newUser();
    const elsewhere = (await signIn(db, log, email, PASSWORD))!;
    await endSession(db, log, token);
    expect(lastLine()).toMatchObject({ level: 20, userId: id, msg: 'Session ended' });
    expect(await sessionUser(db, token)).toBeNull();
    expect(await sessionUser(db, elsewhere.token)).toEqual({ id, email });
    await endSession(db, log, token);
    expect(await sessionUser(db, elsewhere.token)).toEqual({ id, email });
  });

  it('is kept as a hash, so the database does not hold what the cookie does', async () => {
    const { id, token } = await newUser();
    const [stored] = await db.select().from(sessions).where(eq(sessions.userId, id));
    expect(token.length).toBeGreaterThanOrEqual(43);
    expect(JSON.stringify(stored)).not.toContain(token);
    expect(await sessionUser(db, stored!.tokenHash)).toBeNull();
  });

  it('fails loudly for a user without an email address, who can’t have signed in', async () => {
    const [user] = await db.insert(users).values({}).returning();
    const { token } = await startSession(db, log, user!.id);
    await expect(sessionUser(db, token)).rejects.toThrow(`User ${user!.id} has no email address`);
  });

  it('is not found for a made-up token', async () => {
    expect(await sessionUser(db, '')).toBeNull();
    expect(await sessionUser(db, 'made-up')).toBeNull();
  });
});

describe('the database', () => {
  it('refuses an address in capitals, and a second account for one address', async () => {
    const email = newEmail();
    await expect(db.insert(users).values({ email: email.toUpperCase() })).rejects.toMatchObject({ cause: { constraint: 'users_email_lower_case' } });
    await db.insert(users).values({ email });
    await expect(db.insert(users).values({ email })).rejects.toMatchObject({ cause: { constraint: 'users_email' } });
  });

  it('forgets the sessions and link of a deleted user', async () => {
    const { email, id } = await newUser();
    await invite(db, log, ORIGIN, email);
    await db.delete(users).where(eq(users.id, id));
    expect(await db.$count(sessions, eq(sessions.userId, id))).toBe(0);
    expect(await db.$count(passwordLinks, eq(passwordLinks.userId, id))).toBe(0);
  });
});
