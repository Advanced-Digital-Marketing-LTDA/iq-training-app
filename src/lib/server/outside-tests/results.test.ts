import { eq } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { OUTSIDE_TESTS } from '../../outside-tests/tests.js';
import { outsideTests, users } from '../db/schema.js';
import { forSome } from '../testing/arbitraries.js';
import { appConnection, refusesEach } from '../testing/database.js';
import { type OutsideResult, readResult, removeResult, resultsOf, saveResult } from './results.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

function formOf(fields: Record<string, string>): FormData {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return form;
}

const anyNow = fc.date({ min: new Date('2000-01-01'), max: new Date('2100-01-01'), noInvalidDate: true });
const anyTest = fc.constantFrom(...OUTSIDE_TESTS);
const highestOf = (test: string) => (test === 'other' ? 200 : 160);
const dayOfTime = (time: number) => new Date(time).toISOString().slice(0, 10);
const FIRST = Date.UTC(1950, 0, 1);
const DAY = 24 * 3_600_000;
/** A result that a user can send at a time: from 1950 to the day that it is already somewhere. */
const anySent = anyNow.chain(now =>
  anyTest.chain(test => fc.record({ now: fc.constant(now), test: fc.constant(test), day: fc.integer({ min: 0, max: Math.floor((now.getTime() - FIRST) / DAY) + 1 }).map(days => dayOfTime(FIRST + days * DAY)), score: fc.integer({ min: 40, max: highestOf(test) }) }))
);
type Sent = { now: Date; test: string; day: string; score: number };

const read = ({ now, ...fields }: Omit<Sent, 'score'> & { score: string | number }) => readResult(formOf({ test: fields.test, day: fields.day, score: String(fields.score) }), log, now);

/** Every result with this field in place of a good one is refused with the message. */
const refusesField = (field: 'test' | 'day' | 'score', values: (sent: Sent) => fc.Arbitrary<string>, message: string) =>
  fc.assert(
    fc.property(
      anySent.chain(sent => fc.tuple(fc.constant(sent), values(sent))),
      ([sent, value]) => {
        expect(read({ ...sent, [field]: value })).toEqual({ message });
        expect(logs.lines().at(-1)).toMatchObject({ level: 40, field, msg: 'Outside test refused' });
      }
    )
  );

describe('a result from the form', () => {
  it('is a test, a day and a whole score', async () => {
    await fc.assert(
      fc.property(anySent, sent => {
        expect(read(sent)).toEqual({ result: { test: sent.test, takenOn: sent.day, score: sent.score } });
      })
    );
  });

  it('has a score only from 40 to 160, or to 200 for another test', async () => {
    await refusesField(
      'score',
      ({ test }) => fc.oneof(fc.integer({ min: -1000, max: 39 }).map(String), fc.integer({ min: highestOf(test) + 1, max: 10_000 }).map(String), fc.constantFrom('', '118.5', '1e2'), fc.string().filter(text => !/^\d+$/.test(text))),
      'Enter your full scale score as a whole number, from 40 to 160, or to 200 for another test.'
    );
  });

  it('is for no day before 1950 or in the future', async () => {
    await refusesField(
      'day',
      ({ now }) =>
        fc.oneof(
          fc.integer({ min: 1, max: 10_000 }).map(days => dayOfTime(FIRST - days * DAY)),
          fc.integer({ min: 2, max: 10_000 }).map(days => dayOfTime(now.getTime() + days * DAY)),
          fc.constantFrom('', '2001-02-30', 'today'),
          fc.string().filter(text => !/^\d{4}-\d\d-\d\d$/.test(text))
        ),
      'Enter the day you took the test. It can’t be in the future.'
    );
  });

  it('is of a test in the list', async () => {
    await refusesField('test', () => fc.string().filter(text => !(OUTSIDE_TESTS as readonly string[]).includes(text)), 'Pick a test from the list.');
    expect(readResult(new FormData(), log, new Date())).toEqual({ message: 'Pick a test from the list.' });
  });
});

const anyResult = anyTest.chain(test => fc.record({ test: fc.constant(test), takenOn: fc.nat(3).map(after => dayOfTime(FIRST + after * DAY)), score: fc.integer({ min: 40, max: highestOf(test) }) }));
const keyOf = ({ test, takenOn }: { test: string; takenOn: string }) => `${takenOn} ${test}`;
/** The latest day first, and the tests of a day in the order of their names. */
const inOrder = <T extends { test: string; takenOn: string }>(results: readonly T[]) => results.toSorted((a, b) => b.takenOn.localeCompare(a.takenOn) || a.test.localeCompare(b.test));
const withoutScore = ({ test, takenOn }: OutsideResult) => ({ test, takenOn });

describe('the results', () => {
  const scoresOf = async (userId: string) => inOrder((await db.select().from(outsideTests).where(eq(outsideTests.userId, userId))).map(({ test, takenOn, score }) => ({ test, takenOn, score })));

  it('are one for each test and day, latest first, and never tell a score', async () => {
    await forSome(fc.array(fc.record({ result: anyResult, isOther: fc.boolean() }), { maxLength: 10 }), async sent => {
      const users = [await newUser(), await newUser()];
      const kept = [new Map<string, OutsideResult>(), new Map<string, OutsideResult>()];
      for (const { result, isOther } of sent) {
        await saveResult(db, log, users[Number(isOther)]!, result);
        kept[Number(isOther)]!.set(keyOf(result), result);
      }
      for (const [who, userId] of users.entries()) {
        const expected = inOrder([...kept[who]!.values()]);
        expect(await resultsOf(db, log, userId)).toStrictEqual(expected.map(withoutScore));
        expect(await scoresOf(userId)).toEqual(expected);
      }
    }, 10);
  });

  it('are removed one at a time, and only by their own user', async () => {
    await forSome(fc.record({ saved: fc.uniqueArray(anyResult, { minLength: 1, maxLength: 5, selector: keyOf }), pick: fc.nat() }), async ({ saved, pick }) => {
      const [userId, other] = [await newUser(), await newUser()];
      for (const result of saved) await saveResult(db, log, userId, result);
      const gone = saved[pick % saved.length]!;
      const remove = (by: string, fields: Record<string, string>) => removeResult(db, log, by, formOf(fields));
      const fields = { test: gone.test, day: gone.takenOn };
      await expect(remove(other, fields)).rejects.toMatchObject({ reason: 'no-result' });
      expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId: other, msg: 'Outside test request refused' });
      expect(await scoresOf(userId)).toHaveLength(saved.length);
      await remove(userId, fields);
      const left = inOrder(saved.filter(result => result !== gone));
      expect(await scoresOf(userId)).toEqual(left);
      for (const broken of [fields, {}, { ...fields, day: 'x' }, { ...fields, test: 'x' }]) await expect(remove(userId, broken as Record<string, string>)).rejects.toMatchObject({ reason: 'no-result' });
      expect(await scoresOf(userId)).toEqual(left);
    });
  });

  it('are never stored broken, and a failure keeps the score out of the log lines', async () => {
    const userId = await newUser();
    const store = (change: object) => saveResult(db, log, userId, { test: 'sb5', takenOn: '2000-01-01', score: 120, ...change });
    const badScore = anyTest.chain(test => fc.record({ test: fc.constant(test), score: fc.oneof(fc.integer({ min: -1000, max: 39 }), fc.integer({ min: highestOf(test) + 1, max: 10_000 })) }));
    await refusesEach(store, [badScore], 'outside_tests_score');
    await refusesEach(store, [fc.record({ test: fc.string({ unit: 'grapheme-ascii' }).filter(test => !(OUTSIDE_TESTS as readonly string[]).includes(test)) })], 'outside_tests_test');
    // Long enough that it does not come up by chance in an id or a time.
    await forSome(fc.integer({ min: 100_000_000, max: 2_000_000_000 }), async score => {
      const err: unknown = await store({ score }).catch((thrown: unknown) => thrown);
      expect(err).toMatchObject({ cause: { constraint: 'outside_tests_score' } });
      log.error({ err }, 'Failed');
      expect(JSON.stringify(logs.lines().at(-1))).not.toContain(String(score));
    });
    expect(await scoresOf(userId)).toEqual([]);
  });
});
