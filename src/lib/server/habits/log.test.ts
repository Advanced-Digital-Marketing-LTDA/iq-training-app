import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { dailyLogs, users } from '../db/schema.js';
import { appConnection } from '../testing/database.js';
import { logsOf, readLog, saveLog } from './log.js';
import { daysAfter } from './weeks.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

const NOW = new Date('2026-03-02T23:30:00Z');
const read = (fields: Record<string, string>, now = NOW) => {
  const form = new FormData();
  for (const [name, value] of Object.entries({ day: '2026-03-02', sleep: '7.5', exercise: '30', offset: '0', ...fields })) form.set(name, value);
  return readLog(form, log, now);
};

describe('a log from the form', () => {
  it('is in minutes', () => {
    expect(read({})).toEqual({ log: { day: '2026-03-02', sleepMinutes: 450, exerciseMinutes: 30, utcOffsetMinutes: 0 } });
    expect(read({ sleep: '0', exercise: '0' })).toEqual({ log: { day: '2026-03-02', sleepMinutes: 0, exerciseMinutes: 0, utcOffsetMinutes: 0 } });
    expect(read({ sleep: '24', exercise: '1440' })).toEqual({ log: { day: '2026-03-02', sleepMinutes: 1440, exerciseMinutes: 1440, utcOffsetMinutes: 0 } });
    expect(read({ sleep: '7.25' })).toMatchObject({ log: { sleepMinutes: 435 } });
  });

  it.each([
    ['0', '2026-02-23', '2026-03-02'],
    ['29', '2026-02-23', '2026-03-02'],
    ['30', '2026-02-24', '2026-03-03'],
    ['840', '2026-02-24', '2026-03-03'],
    ['-720', '2026-02-23', '2026-03-02']
  ])('is for the last week where the user is, at %s minutes from UTC', (offset, first, last) => {
    for (const day of [first, last]) expect(read({ offset, day })).toMatchObject({ log: { day, utcOffsetMinutes: Number(offset) } });
    for (const day of [daysAfter(first, -1), daysAfter(last, 1)]) expect(read({ offset, day })).toEqual({ message: 'Pick a day of the last week.' });
  });

  it('is for the day before where it is still yesterday', () => {
    const morning = new Date('2026-03-02T05:00:00Z');
    expect(read({ offset: '-360', day: '2026-03-02' }, morning)).toEqual({ message: 'Pick a day of the last week.' });
    expect(read({ offset: '-360', day: '2026-03-01' }, morning)).toMatchObject({ log: { day: '2026-03-01' } });
  });

  it.each(['x', '1.5', '841', '-721'])('is refused with the time zone %j', offset => {
    expect(read({ offset })).toEqual({ message: 'Your browser gave a time zone that does not exist.' });
  });

  it.each([ '', 'today', '2026-02-30', '2026-3-2', '2026-03-02T00:00:00Z'])('is not for the day %j', day => {
    expect(read({ day })).toEqual({ message: 'Pick a day of the last week.' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, msg: 'Daily log refused' });
  });

  it.each(['', ' ', '-1', '24.25', '7.1', '7,5', 'x', '1e1', 'Infinity'])('has no sleep of %j hours', sleep => {
    expect(read({ sleep })).toEqual({ message: 'Enter your sleep in hours, from 0 to 24, in steps of a quarter.' });
  });

  it.each(['', '-1', '1441', '7.5', 'x'])('has no exercise of %j minutes', exercise => {
    expect(read({ exercise })).toEqual({ message: 'Enter your exercise in whole minutes, from 0 to 1440.' });
  });

  it('says so when the time zone was not sent', () => {
    const message = 'Your browser did not send its time zone. Reload the page and save again.';
    expect(read({ offset: '' })).toEqual({ message });
    expect(readLog(new FormData(), log, NOW)).toEqual({ message });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, msg: 'Daily log refused' });
  });
});

describe('the daily logs', () => {
  it('are one for each day, which the last one sent replaces except for its time zone, latest day first', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const entry = (day: string, sleepMinutes: number) => ({ day, sleepMinutes, exerciseMinutes: 5, utcOffsetMinutes: -60 });
    await saveLog(db, log, userId, entry('2026-03-01', 400));
    await saveLog(db, log, userId, entry('2026-03-02', 410));
    await saveLog(db, log, other, entry('2026-03-01', 100));
    await saveLog(db, log, userId, { ...entry('2026-03-01', 420), exerciseMinutes: 60, utcOffsetMinutes: 0 });
    expect(await logsOf(db, log, userId)).toEqual([entry('2026-03-02', 410), { ...entry('2026-03-01', 420), exerciseMinutes: 60 }]);
    expect(await logsOf(db, log, other)).toEqual([entry('2026-03-01', 100)]);
  });

  it('belong to the user they are saved for, whatever else the log carries', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const carrying = { day: '2026-03-01', sleepMinutes: 400, exerciseMinutes: 5, utcOffsetMinutes: 0, userId: other };
    for (const sleepMinutes of [400, 410]) await saveLog(db, log, userId, { ...carrying, sleepMinutes });
    expect(await logsOf(db, log, userId)).toMatchObject([{ day: '2026-03-01', sleepMinutes: 410 }]);
    expect(await logsOf(db, log, other)).toEqual([]);
  });

  it('leave what was logged out of the log lines when they can’t be stored', async () => {
    const userId = await newUser();
    const err: unknown = await saveLog(db, log, userId, { day: '2026-03-01', sleepMinutes: 7531, exerciseMinutes: 8642, utcOffsetMinutes: 0 }).catch((thrown: unknown) => thrown);
    log.error({ err }, 'Failed');
    const line = logs.lines().at(-1)!;
    expect(line).toMatchObject({ err: { query: expect.stringContaining('insert into "daily_logs"'), cause: { constraint: 'daily_logs_ranges' } } });
    expect(JSON.stringify(line)).not.toMatch(/7531|8642/);
    expect((line.err as { stack: string }).stack).toContain('at ');
  });

  it.each([{ sleepMinutes: -1 }, { sleepMinutes: 1441 }, { exerciseMinutes: -1 }, { exerciseMinutes: 1441 }, { utcOffsetMinutes: -721 }, { utcOffsetMinutes: 841 }])('are never stored broken: %o', async broken => {
    const userId = await newUser();
    await expect(saveLog(db, log, userId, { day: '2026-03-01', sleepMinutes: 1, exerciseMinutes: 1, utcOffsetMinutes: 0, ...broken })).rejects.toMatchObject({ cause: { constraint: 'daily_logs_ranges' } });
    expect(await db.$count(dailyLogs, eq(dailyLogs.userId, userId))).toBe(0);
  });
});
