import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { finishedChecks } from './checks/checks.js';
import { checks, experimentalOrders, outsideTests, users } from './db/schema.js';
import { finishers, testedUsers } from './pooled.js';
import { forSome } from './testing/arbitraries.js';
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

const between = (min: number, max: number) => fc.integer({ min, max });

describe('the users who finished the program', () => {
  it('are the ones who trained and finished a long check from week 12 on, with their checks up to the first of those', { timeout: 120_000 }, async () => {
    const histories = fc.record({
      // A long check of week 12 can be made up for within three weeks. After that the next one is due in week 18.
      done: fc.tuple(between(1, 5), between(12, 15), between(16, 17), between(18, 21)).map(([short, long, after, later]) => [0, short, long, after, later]),
      late: between(13, 15).map(week => [0, 6, week]),
      missedLong: fc.tuple(between(16, 17), between(18, 21)).map(([short, long]) => [0, 6, short, long]),
      tooFew: between(12, 15).map(week => [0, week]),
      beforeLong: between(16, 17).map(week => [0, 6, week]),
      beforeTwelve: between(7, 11).map(week => [0, 6, week])
    });
    await forSome(
      histories,
      async weeks => {
        const done = await newUser(weeks.done);
        const late = await newUser(weeks.late);
        const missedLong = await newUser(weeks.missedLong);
        const tooFew = await newUser(weeks.tooFew);
        const untrained = await newUser(weeks.late, false);
        const others = [tooFew, untrained, await newUser(weeks.beforeLong), await newUser(weeks.beforeTwelve), await newUser([0, 6])];
        // This one has only begun the check of week 12.
        await daysPass(others.at(-1)!.id, 42);
        await startOnly(others.at(-1)!.id);
        const found = await finishers(db, log);
        const weeksOf = (place: number | null) => found.filter(user => user.place === place).map(user => user.checks.map(({ week }) => week));
        expect(weeksOf(done.place)).toEqual([weeks.done.slice(0, 3)]);
        expect(weeksOf(missedLong.place)).toEqual([weeks.missedLong]);
        expect(weeksOf(late.place)).toEqual([weeks.late]);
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
      },
      1
    );
  });
});

describe('the users with outside tests', () => {
  it('have only the results of listed tests, with all their finished checks', async () => {
    const results = fc.array(fc.record({ test: fc.constantFrom('sb5' as const), score: between(60, 160) }), { minLength: 1, maxLength: 3 });
    await forSome(
      fc.tuple(results, between(1, 2), between(3000, 9000)),
      async ([listed, checkCount, year]) => {
        const { id } = await newUser([0, 1].slice(0, checkCount));
        const { id: unlisted } = await newUser([0]);
        const { id: unchecked } = await newUser([]);
        // The years tell the results of this run apart from all others.
        const day = (of: number, month: number) => `${of}-${String(month).padStart(2, '0')}-05`;
        const mine = listed.map((result, i) => ({ ...result, takenOn: day(year, i + 1) }));
        const theirs = { test: 'sb5' as const, score: 100, takenOn: day(year, 10) };
        await db.insert(outsideTests).values([
          ...mine.map(result => ({ userId: id, ...result })),
          { userId: id, test: 'other', score: 120, takenOn: day(year, 11) },
          { userId: unlisted, test: 'other', score: 120, takenOn: day(year, 12) },
          { userId: unchecked, ...theirs }
        ]);
        const found = await testedUsers(db, log);
        const ofThisRun = found.filter(user => user.results.some(({ takenOn }) => takenOn.startsWith(`${year}-`)));
        expect(ofThisRun).toHaveLength(2);
        expect(ofThisRun.find(user => user.checks.length > 0)).toMatchObject({ results: mine, checks: await finishedChecks(db, log, id) });
        expect(ofThisRun.find(user => user.checks.length === 0)).toMatchObject({ results: [theirs] });
        expect((await finishedChecks(db, log, id)).length).toBe(checkCount);
        await db.delete(outsideTests).where(eq(outsideTests.userId, id));
        await db.delete(outsideTests).where(eq(outsideTests.userId, unchecked));
      },
      3
    );
  });
});
