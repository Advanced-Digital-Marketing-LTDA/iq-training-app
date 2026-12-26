import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { finishedChecks } from './checks/checks.js';
import { checks, experimentalOrders, outsideTests, users } from './db/schema.js';
import { finishers, testedUsers } from './pooled.js';
import { checkTaker } from './testing/checks.js';
import { appConnection } from './testing/database.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
const { takeCheck, startOnly, daysPass } = checkTaker(db, log);
afterAll(() => pool.end());

/** A user who took the checks of these weeks, with a place in the order of the exercises unless they never trained. */
async function newUser(weeks: readonly number[], hasTrained = true): Promise<{ id: string; place: number | null }> {
  const [user] = await db.insert(users).values({ email: `${randomUUID()}@example.com` }).returning();
  const id = user!.id;
  for (const [i, week] of weeks.entries()) {
    await takeCheck(id);
    await daysPass(id, 7 * ((weeks[i + 1] ?? week) - week));
  }
  if (!hasTrained) return { id, place: null };
  const [order] = await db.insert(experimentalOrders).values({ userId: id }).returning();
  return { id, place: order!.place };
}

describe('the users who finished the program', () => {
  it('are the ones with a long check from week 12 on, with their checks up to the first of those', { timeout: 60_000 }, async () => {
    const done = await newUser([0, 5, 12, 13, 18]);
    const late = await newUser([0, 6, 14]);
    const missedLong = await newUser([0, 6, 16, 18]);
    const tooFew = await newUser([0, 12]);
    const untrained = await newUser([0, 6, 12], false);
    const others = [tooFew, untrained, await newUser([0, 6, 16]), await newUser([0, 6, 11]), await newUser([0, 6])];
    // This one has only begun the check of week 12.
    await daysPass(others.at(-1)!.id, 42);
    await startOnly(others.at(-1)!.id);
    const found = await finishers(db, log);
    const weeksOf = (place: number | null) => found.filter(user => user.place === place).map(user => user.checks.map(({ week }) => week));
    expect(weeksOf(done.place)).toEqual([[0, 5, 12]]);
    expect(weeksOf(missedLong.place)).toEqual([[0, 6, 16, 18]]);
    expect(weeksOf(late.place)).toEqual([[0, 6, 14]]);
    for (const { place } of others) expect(weeksOf(place)).toEqual([]);
    const [first] = await db.select().from(checks).where(and(eq(checks.userId, done.id), eq(checks.week, 0)));
    const all = await finishedChecks(db, log, done.id);
    expect(found.find(({ place }) => place === done.place)).toEqual({ place: done.place, startedAt: first!.startedAt, checks: all.slice(0, 3) });
    expect(logs.lines().findLast(({ msg }) => msg === 'Users who finished the program looked up')!.users).toBe(found.length);
    // Other tests can have users in the same database.
    const own = [done, late, missedLong, ...others].map(({ id }) => id);
    const leftOut = logs.lines().filter(({ msg, userId }) => msg === 'User left out of the comparison' && own.includes(String(userId)));
    expect(leftOut.map(({ userId, checks: count, reason }) => ({ userId, count, reason }))).toEqual(
      expect.arrayContaining([{ userId: tooFew.id, count: 2, reason: 'too few checks' }, { userId: untrained.id, count: 3, reason: 'never trained' }])
    );
    expect(leftOut).toHaveLength(2);
  });
});

describe('the users with outside tests', () => {
  it('have only the results of listed tests, with all their finished checks', async () => {
    const { id } = await newUser([0, 1]);
    const { id: unlisted } = await newUser([0]);
    const { id: another } = await newUser([]);
    const result = { test: 'sb5', takenOn: '2027-01-05', score: 131 } as const;
    await db.insert(outsideTests).values([
      { userId: id, ...result },
      { userId: id, ...result, takenOn: '2027-04-05' },
      { userId: id, ...result, test: 'other', score: 187 },
      { userId: unlisted, ...result, test: 'other', score: 186 },
      { userId: another, ...result, score: 132 }
    ]);
    const found = await testedUsers(db, log);
    const own = found.filter(({ results }) => results.some(({ score }) => score === 131));
    expect(own).toHaveLength(1);
    expect(own[0]!.results).toHaveLength(2);
    expect(own[0]!.results).toEqual(expect.arrayContaining([expect.objectContaining(result), expect.objectContaining({ ...result, takenOn: '2027-04-05' })]));
    expect(own[0]!.checks).toEqual(await finishedChecks(db, log, id));
    expect(own[0]!.checks).toHaveLength(2);
    expect(found.find(({ results }) => results[0]!.score === 132)!.checks).toEqual([]);
    expect(found.some(({ results }) => results.some(({ score }) => score > 180))).toBe(false);
  });
});
