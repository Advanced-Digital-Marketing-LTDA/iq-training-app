import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { passwordLinks, sessions, users } from '../db/schema.js';
import { anyPassword, forSome } from '../testing/arbitraries.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { choosePassword, invite, linkOwner } from './invites.js';
import { hashPassword } from './password.js';
import { endSession, sessionUser, signIn, startSession } from './sessions.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

const ORIGIN = 'https://iq.example.com';
const newEmail = () => `${randomUUID()}@example.com`;
/** Two passwords that are not the same one. */
const twoPasswords = fc.uniqueArray(anyPassword, { minLength: 2, maxLength: 2, selector: password => password.normalize('NFC') });
const tokenOf = (link: string) => new URL(link).searchParams.get('token')!;
const inviteToken = async (email: string) => tokenOf(await invite(db, log, ORIGIN, email));
const account = async (email: string) => (await db.select().from(users).where(eq(users.email, email)))[0]!;

/** A new user with this password, and the token of their first session. */
async function newUser(password: string) {
  const email = newEmail();
  const { token } = (await choosePassword(db, log, await inviteToken(email), password))!;
  return { email, id: (await account(email)).id, token };
}

const expiresIn = (seconds: number) => sql`now() + make_interval(secs => ${seconds})`;

const lastLine = () => logs.lines().at(-1);

describe('an invite link', () => {
  it('leads to the page for choosing a password, and belongs to the invited person', async () => {
    await forSome(fc.webUrl(), async site => {
      const email = newEmail();
      const link = new URL(await invite(db, log, site, email));
      expect([link.origin, link.pathname]).toEqual([new URL(site).origin, '/set-password']);
      expect(await linkOwner(db, tokenOf(link.href))).toEqual({ id: (await account(email)).id, email });
      expect((await account(email)).passwordHash).toBeNull();
    });
  });

  it('is for one account per address, however the address is written', async () => {
    const space = fc.stringMatching(/^[ \t\n]{0,3}$/);
    await forSome(fc.tuple(fc.array(fc.boolean(), { minLength: 48, maxLength: 48 }), space, space), async ([capitals, before, after]) => {
      const email = newEmail();
      await invite(db, log, ORIGIN, email);
      await invite(db, log, ORIGIN, `${before}${[...email].map((letter, i) => (capitals[i] ? letter.toUpperCase() : letter)).join('')}${after}`);
      expect(await db.$count(users, eq(users.email, email))).toBe(1);
    });
  });

  it('is refused for what is not an address', async () => {
    const word = fc.stringMatching(/^[a-z]{1,10}$/);
    const bad = fc.oneof(fc.string().filter(text => !text.includes('@')), fc.tuple(word, word).map(([name, host]) => `${name}@${host}`), fc.tuple(word, word).map(([one, two]) => `${one}@example.com, ${two}@example.com`));
    await forSome(bad, address => expect(invite(db, log, ORIGIN, address)).rejects.toThrow('is not an email address'), 30);
  });

  it('ends the links before it', async () => {
    await forSome(fc.integer({ min: 2, max: 5 }), async count => {
      const email = newEmail();
      const tokens: string[] = [];
      for (let i = 0; i < count; i++) tokens.push(await inviteToken(email));
      const owners = await Promise.all(tokens.map(token => linkOwner(db, token)));
      expect(owners.map(owner => owner?.email)).toEqual(tokens.map((_, i) => (i === count - 1 ? email : undefined)));
    });
  });

  it('lasts seven days, and does nothing after that', async () => {
    await forSome(fc.tuple(anyPassword, fc.integer({ min: 0, max: 10_000_000 })), async ([password, past]) => {
      const token = await inviteToken(newEmail());
      const { id } = (await linkOwner(db, token))!;
      const [{ left } = { left: 0 }] = await db.select({ left: sql<number>`extract(epoch from ${passwordLinks.expiresAt} - now())::float8` }).from(passwordLinks).where(eq(passwordLinks.userId, id));
      expect(left).toBeGreaterThan(7 * 86_400 - 60);
      expect(left).toBeLessThanOrEqual(7 * 86_400);
      await db.update(passwordLinks).set({ expiresAt: expiresIn(-past) }).where(eq(passwordLinks.userId, id));
      expect(await linkOwner(db, token)).toBeNull();
      expect(await choosePassword(db, log, token, password)).toBeNull();
      expect((await db.select().from(users).where(eq(users.id, id)))[0]!.passwordHash).toBeNull();
    });
  });

  it('is never written to the log or the database as it is', async () => {
    await forSome(anyPassword, async password => {
      const email = newEmail();
      const token = await inviteToken(email);
      const { id } = await account(email);
      const [stored] = await db.select().from(passwordLinks).where(eq(passwordLinks.userId, id));
      expect(JSON.stringify(stored)).not.toContain(token);
      await choosePassword(db, log, token, password);
      expect(logs.raw()).not.toContain(token);
      expect(logs.lines().filter(line => line.userId === id).map(({ msg }) => msg)).toEqual(['Password link made', 'Password chosen', 'Session started']);
    });
  });
});

describe('choosing a password', () => {
  it('works once per link, and signs the user in', async () => {
    await forSome(twoPasswords, async ([password, another]) => {
      const email = newEmail();
      const token = await inviteToken(email);
      const session = await choosePassword(db, log, token, password!);
      expect(await sessionUser(db, session!.token)).toEqual({ id: (await account(email)).id, email });
      expect(await signIn(db, log, email, password!)).not.toBeNull();
      expect(await choosePassword(db, log, token, another!)).toBeNull();
      expect(lastLine()).toMatchObject({ level: 40, msg: 'Password link refused' });
      expect(await signIn(db, log, email, another!)).toBeNull();
    });
  });

  it('happens once when the same link is sent several times at the same time', async () => {
    await forSome(fc.array(anyPassword, { minLength: 2, maxLength: 4 }), async passwords => {
      const token = await inviteToken(newEmail());
      const results = await Promise.all(passwords.map(password => choosePassword(db, log, token, password)));
      expect(results.filter(result => result !== null)).toHaveLength(1);
    });
  });

  it('replaces a forgotten password and signs every browser of this user out', async () => {
    await forSome(twoPasswords, async ([password, next]) => {
      const { email, token } = await newUser(password!);
      const bystander = await newUser(password!);
      const link = await inviteToken(email);
      expect(await sessionUser(db, token)).not.toBeNull();
      expect(await signIn(db, log, email, password!)).not.toBeNull();
      await choosePassword(db, log, link, next!);
      expect(await sessionUser(db, token)).toBeNull();
      expect(await sessionUser(db, bystander.token)).not.toBeNull();
      expect(await signIn(db, log, email, password!)).toBeNull();
      expect(await signIn(db, log, email, next!)).not.toBeNull();
    });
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
    await forSome(
      twoPasswords,
      async ([password, next]) => {
        const { email, id } = await newUser(password!);
        const session = await whileHeld(id, () => signIn(db, log, email, password!), async tx => {
          await tx.update(users).set({ passwordHash: await hashPassword(next!) }).where(eq(users.id, id));
          await tx.delete(sessions).where(eq(sessions.userId, id));
        });
        expect(session).toBeNull();
        expect(await db.$count(sessions, eq(sessions.userId, id))).toBe(0);
        expect(lastLine()).toMatchObject({ level: 40, userId: id, isTooLong: false, isReplaced: true, msg: 'Sign-in refused' });
      },
      2
    );
  });

  it('a deleted user gets no session', async () => {
    await forSome(
      anyPassword,
      async password => {
        const { email, id } = await newUser(password);
        expect(await whileHeld(id, () => signIn(db, log, email, password), tx => tx.delete(users).where(eq(users.id, id)))).toBeNull();
      },
      2
    );
  });

  it('a new link ends the one that is being used', async () => {
    await forSome(
      fc.tuple(anyPassword, fc.uuid()),
      async ([password, tokenHash]) => {
        const email = newEmail();
        const token = await inviteToken(email);
        const { id } = await account(email);
        const session = await whileHeld(id, () => choosePassword(db, log, token, password), tx => tx.update(passwordLinks).set({ tokenHash }).where(eq(passwordLinks.userId, id)));
        expect(session).toBeNull();
        expect((await account(email)).passwordHash).toBeNull();
      },
      2
    );
  });
});

describe('signing in', () => {
  it('writes neither passwords nor session tokens to the log', async () => {
    await forSome(twoPasswords, async ([password, wrong]) => {
      const { email, token } = await newUser(password!);
      const second = (await signIn(db, log, email, password!))!;
      await signIn(db, log, email, wrong!);
      await endSession(db, log, token);
      for (const secret of [password!, wrong!, token, second.token]) expect(logs.raw()).not.toContain(JSON.stringify(secret).slice(1, -1));
    });
  });

  it('is refused for a password longer than any account has, without hashing it', async () => {
    const { email, id } = await newUser('a password of this user');
    const length = fc.oneof(fc.integer({ min: 1001, max: 100_000 }), fc.integer({ min: 1, max: 1000 }), fc.constantFrom(1000, 1001));
    await forSome(
      length,
      async characters => {
        expect(await signIn(db, log, email, 'x'.repeat(characters))).toBeNull();
        expect(lastLine()).toMatchObject({ level: 40, userId: id, isTooLong: characters > 1000, isReplaced: false, msg: 'Sign-in refused' });
      },
      10
    );
  });

  it('fails loudly when the stored hash can’t be read, and says whose it is', async () => {
    const { email, id } = await newUser('a password of this user');
    await forSome(fc.tuple(fc.stringMatching(/^[a-z$=,0-9]{1,60}$/), anyPassword), async ([garbled, password]) => {
      await db.update(users).set({ passwordHash: garbled }).where(eq(users.id, id));
      await expect(signIn(db, log, email, password)).rejects.toThrow('The stored password hash can’t be read');
      expect(lastLine()).toMatchObject({ level: 50, userId: id, msg: 'Password could not be checked' });
    });
  });

  it('starts a session of 90 days for the right password', async () => {
    await forSome(anyPassword, async password => {
      const { email, id } = await newUser(password);
      const session = (await signIn(db, log, email, password))!;
      expect(await sessionUser(db, session.token)).toEqual({ id, email });
      const days = (session.expiresAt.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(89.9);
      expect(days).toBeLessThan(90.1);
      expect(lastLine()).toMatchObject({ level: 20, userId: id, msg: 'Session started' });
    });
  });

  it('is refused for a wrong password, an unknown address and an account without a password, each logged', async () => {
    const { email, id } = await newUser('a password of this user');
    const invited = newEmail();
    await invite(db, log, ORIGIN, invited);
    const users = [[email, id], [newEmail(), undefined], [invited, (await account(invited)).id]] as const;
    await forSome(fc.tuple(fc.constantFrom(...users), fc.string({ maxLength: 60 })), async ([[address, userId], wrong]) => {
      expect(await signIn(db, log, address, wrong)).toBeNull();
      const line = lastLine()!;
      expect(line).toMatchObject({ level: 40, msg: 'Sign-in refused' });
      expect(line.userId).toBe(userId);
    }, 15);
  });

  it('takes as long for an unknown address, or one that was only invited, as for a wrong password', async () => {
    const { email } = await newUser('a password of this user');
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

  it('clears away the sessions of this user that have expired, and no others', async () => {
    await forSome(fc.tuple(anyPassword, fc.nat(4), fc.nat(4), fc.nat(10_000_000)), async ([password, expired, live, past]) => {
      const { email, id } = await newUser(password);
      const other = await newUser(password);
      for (let i = 0; i < expired; i++) await startSession(db, log, id);
      await db.update(sessions).set({ expiresAt: expiresIn(-past) }).where(sql`${sessions.userId} in (${id}, ${other.id})`);
      // Made directly, so that starting them clears nothing away.
      for (let i = 0; i < live; i++) await db.insert(sessions).values({ userId: id, tokenHash: randomUUID(), expiresAt: expiresIn(1000) });
      await signIn(db, log, email, password);
      expect(await db.$count(sessions, eq(sessions.userId, id))).toBe(live + 1);
      expect(await db.$count(sessions, eq(sessions.userId, other.id))).toBe(1);
    });
  });
});

describe('a session', () => {
  /** A user with several browsers signed in, without the cost of passwords. */
  async function signedIn(count: number) {
    const email = newEmail();
    const [user] = await db.insert(users).values({ email }).returning();
    const tokens: string[] = [];
    for (let i = 0; i < count; i++) tokens.push((await startSession(db, log, user!.id)).token);
    return { id: user!.id, email, tokens };
  }
  const whose = (tokens: string[]) => Promise.all(tokens.map(token => sessionUser(db, token)));

  it('lasts until it expires', async () => {
    await forSome(fc.integer({ min: -10_000_000, max: 10_000_000 }).filter(seconds => Math.abs(seconds) > 60 || seconds === 0), async seconds => {
      const { id, email, tokens } = await signedIn(1);
      await db.update(sessions).set({ expiresAt: expiresIn(seconds) }).where(eq(sessions.userId, id));
      expect(await sessionUser(db, tokens[0]!)).toEqual(seconds > 0 ? { id, email } : null);
    }, 20);
  });

  it('ends on signing out, and only that one', async () => {
    await forSome(fc.tuple(fc.integer({ min: 2, max: 5 }), fc.nat(100)), async ([count, pick]) => {
      const { id, email, tokens } = await signedIn(count);
      const ended = pick % count;
      await endSession(db, log, tokens[ended]!);
      expect(lastLine()).toMatchObject({ level: 20, userId: id, msg: 'Session ended' });
      await endSession(db, log, tokens[ended]!);
      expect(await whose(tokens)).toEqual(tokens.map((_, i) => (i === ended ? null : { id, email })));
    });
  });

  it('is kept as a hash, so the database does not hold what the cookie does', async () => {
    await forSome(fc.integer({ min: 1, max: 4 }), async count => {
      const { id, tokens } = await signedIn(count);
      const stored = await db.select().from(sessions).where(eq(sessions.userId, id));
      for (const token of tokens) {
        expect(token.length).toBeGreaterThanOrEqual(43);
        expect(JSON.stringify(stored)).not.toContain(token);
      }
      expect(await whose(stored.map(({ tokenHash }) => tokenHash))).toEqual(stored.map(() => null));
    });
  });

  it('fails loudly for a user without an email address, who can’t have signed in', async () => {
    const [user] = await db.insert(users).values({}).returning();
    const { token } = await startSession(db, log, user!.id);
    await expect(sessionUser(db, token)).rejects.toThrow(`User ${user!.id} has no email address`);
  });

  it('is not found for a made-up token', async () => {
    await forSome(fc.string({ maxLength: 60 }), async token => expect(await sessionUser(db, token)).toBeNull(), 30);
  });
});

describe('the database', () => {
  it('refuses an address in capitals, and a second account for one address', async () => {
    await forSome(fc.stringMatching(/^[a-z]{0,8}[A-Z][a-zA-Z]{0,8}$/), async name => {
      const email = newEmail();
      await expect(db.insert(users).values({ email: `${name}${email}` })).rejects.toMatchObject({ cause: { constraint: 'users_email_lower_case' } });
      await db.insert(users).values({ email });
      await expect(db.insert(users).values({ email })).rejects.toMatchObject({ cause: { constraint: 'users_email' } });
    });
  });

  it('forgets the sessions and link of a deleted user', async () => {
    await forSome(fc.integer({ min: 1, max: 4 }), async count => {
      const email = newEmail();
      await invite(db, log, ORIGIN, email);
      const { id } = await account(email);
      for (let i = 0; i < count; i++) await startSession(db, log, id);
      await db.delete(users).where(eq(users.id, id));
      expect(await db.$count(sessions, eq(sessions.userId, id))).toBe(0);
      expect(await db.$count(passwordLinks, eq(passwordLinks.userId, id))).toBe(0);
    });
  });
});
