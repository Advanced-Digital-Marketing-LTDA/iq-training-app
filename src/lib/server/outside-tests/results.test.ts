import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { outsideTests, users } from '../db/schema.js';
import { appConnection } from '../testing/database.js';
import { readResult, removeResult, resultsOf, saveResult } from './results.js';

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

const NOW = new Date('2027-03-02T12:00:00Z');
const read = (fields: Record<string, string>) => readResult(formOf({ test: 'wais-5', day: '2027-03-01', score: '118', ...fields }), log, NOW);

describe('a result from the form', () => {
  it('is a test, a day and a whole score', () => {
    expect(read({})).toEqual({ result: { test: 'wais-5', takenOn: '2027-03-01', score: 118 } });
    for (const score of [40, 160]) expect(read({ score: String(score) })).toMatchObject({ result: { score } });
    expect(read({ test: 'other', score: '200' })).toMatchObject({ result: { test: 'other', score: 200 } });
    for (const day of ['1950-01-01', '2027-03-03']) expect(read({ day })).toMatchObject({ result: { takenOn: day } });
  });

  it.each(['', '39', '161', '118.5', '-118', '1e2', 'x'])('has no score of %j', score => {
    expect(read({ score })).toEqual({ message: 'Enter your full scale score as a whole number, from 40 to 160, or to 200 for another test.' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, field: 'score', msg: 'Outside test refused' });
  });

  it('has a limit for other tests too', () => {
    expect(read({ test: 'other', score: '201' })).toHaveProperty('message');
  });

  it.each(['', '1949-12-31', '2027-03-04', '2027-02-30', 'today'])('is not for the day %j', day => {
    expect(read({ day })).toEqual({ message: 'Enter the day you took the test. It can’t be in the future.' });
  });

  it('is of a test in the list', () => {
    expect(read({ test: 'raven' })).toEqual({ message: 'Pick a test from the list.' });
    expect(readResult(new FormData(), log, NOW)).toEqual({ message: 'Pick a test from the list.' });
  });
});

describe('the results', () => {
  const scoresOf = async (userId: string) => (await db.select().from(outsideTests).where(eq(outsideTests.userId, userId))).map(({ test, takenOn, score }) => ({ test, takenOn, score }));

  it('are one for each test and day, latest first, and never tell a score', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    await saveResult(db, log, userId, { test: 'sb5', takenOn: '2027-01-05', score: 120 });
    await saveResult(db, log, userId, { test: 'wais-5', takenOn: '2027-02-05', score: 110 });
    await saveResult(db, log, userId, { test: 'sb5', takenOn: '2027-01-05', score: 125 });
    await saveResult(db, log, other, { test: 'sb5', takenOn: '2027-01-05', score: 90 });
    expect(await resultsOf(db, log, userId)).toEqual([{ test: 'wais-5', takenOn: '2027-02-05' }, { test: 'sb5', takenOn: '2027-01-05' }]);
    expect(await scoresOf(userId)).toContainEqual({ test: 'sb5', takenOn: '2027-01-05', score: 125 });
    expect(await scoresOf(other)).toEqual([{ test: 'sb5', takenOn: '2027-01-05', score: 90 }]);
  });

  it('are removed one at a time, and only by their own user', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const mine = { test: 'sb5', takenOn: '2027-01-05', score: 120 } as const;
    for (const result of [mine, { ...mine, takenOn: '2027-02-05' }, { ...mine, test: 'other' } as const]) await saveResult(db, log, userId, result);
    const remove = (by: string, fields: Record<string, string>) => removeResult(db, log, by, formOf(fields));
    const fields = { test: 'sb5', day: '2027-01-05' };
    await expect(remove(other, fields)).rejects.toMatchObject({ reason: 'no-result' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId: other, msg: 'Outside test request refused' });
    expect(await scoresOf(userId)).toHaveLength(3);
    await remove(userId, fields);
    expect(await resultsOf(db, log, userId)).toEqual([{ test: 'sb5', takenOn: '2027-02-05' }, { test: 'other', takenOn: '2027-01-05' }]);
    for (const broken of [fields, {}, { ...fields, day: 'x' }, { ...fields, test: 'x' }]) await expect(remove(userId, broken as Record<string, string>)).rejects.toMatchObject({ reason: 'no-result' });
    expect(await scoresOf(userId)).toHaveLength(2);
  });

  it('are never stored broken, and a failure keeps the score out of the log lines', async () => {
    const userId = await newUser();
    for (const [broken, constraint] of [[{ score: 39 }, 'outside_tests_score'], [{ score: 7531 }, 'outside_tests_score'], [{ score: 161 }, 'outside_tests_score'], [{ test: 'other', score: 201 }, 'outside_tests_score'], [{ test: 'x' as 'sb5' }, 'outside_tests_test']] as const) {
      const err: unknown = await saveResult(db, log, userId, { test: 'sb5', takenOn: '2027-01-05', score: 120, ...broken }).catch((thrown: unknown) => thrown);
      expect(err).toMatchObject({ cause: { constraint } });
      log.error({ err }, 'Failed');
      expect(JSON.stringify(logs.lines().at(-1))).not.toContain('7531');
    }
    expect(await scoresOf(userId)).toEqual([]);
  });
});
