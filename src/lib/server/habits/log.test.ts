import { eq } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { dailyLogs, users } from '../db/schema.js';
import { forSome } from '../testing/arbitraries.js';
import { appConnection, pastBounds, refusesEach } from '../testing/database.js';
import { logsOf, readLog, saveLog } from './log.js';
import { type DailyLog, dayOf, daysAfter } from './weeks.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

const anyNow = fc.date({ min: new Date('2000-01-01'), max: new Date('2100-01-01'), noInvalidDate: true });
const anyOffset = fc.integer({ min: -720, max: 840 });
const anyQuarters = fc.integer({ min: 0, max: 96 });
const anyMinutes = fc.integer({ min: 0, max: 1440 });
/** What the form of a user sends on a day of the last week, and when. */
const anySent = fc.record({ now: anyNow, offset: anyOffset, back: fc.integer({ min: 0, max: 7 }), quarters: anyQuarters, exercise: anyMinutes });

type Sent = typeof anySent extends fc.Arbitrary<infer T> ? T : never;
const fieldsOf = ({ now, offset, back, quarters, exercise }: Sent): Record<string, string> => ({ day: daysAfter(dayOf(now, offset), -back), sleep: String(quarters / 4), exercise: String(exercise), offset: String(offset) });

function read(fields: Record<string, string>, now: Date) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return readLog(form, log, now);
}

/** Every form with this field in place of a good one is refused with the message, and the refusal is logged. */
const refusesField = (name: string, values: (sent: Sent) => fc.Arbitrary<string>, message: string) =>
  fc.assert(
    fc.property(
      anySent.chain(sent => fc.tuple(fc.constant(sent), values(sent))),
      ([sent, value]) => {
        expect(read({ ...fieldsOf(sent), [name]: value }, sent.now)).toEqual({ message });
        expect(logs.lines().at(-1)).toMatchObject({ level: 40, msg: 'Daily log refused' });
      }
    )
  );

const beyond = (min: number, max: number) => fc.oneof(fc.integer({ min: min - 100_000, max: min - 1 }), fc.integer({ min: max + 1, max: max + 100_000 }));
const notANumber = fc.oneof(fc.constantFrom('', ' ', '7,5', '1e1', 'Infinity'), fc.string().filter(text => !/^\d+(\.\d+)?$/.test(text)));

describe('a log from the form', () => {
  it('is in minutes, for any day of the last week where the user is', async () => {
    await fc.assert(
      fc.property(anySent, sent => {
        expect(read(fieldsOf(sent), sent.now)).toEqual({ log: { day: fieldsOf(sent).day, sleepMinutes: sent.quarters * 15, exerciseMinutes: sent.exercise, utcOffsetMinutes: sent.offset } });
      })
    );
  });

  it('is for no other day', async () => {
    await refusesField(
      'day',
      ({ now, offset }) => {
        const today = dayOf(now, offset);
        return fc.oneof(
          beyond(0, 7).map(back => daysAfter(today, -(back % 10_000))).filter(day => day !== today && (day > today || day < daysAfter(today, -7))),
          // The day written another way, a day that no month has, or no day at all.
          fc.constantFrom(`${today}T00:00:00Z`, today.replaceAll('-', '-0'), `${today.slice(0, 8)}32`),
          // The day before, which is in time, with more after it.
          fc.constantFrom(' ', 'x', 'T00:00:00Z').map(more => `${daysAfter(today, -1)}${more}`),
          fc.string().filter(text => !/^\d{4}-\d\d-\d\d$/.test(text))
        );
      },
      'Pick a day of the last week.'
    );
  });

  it('is for no day that a month does not have, though it would be in time', async () => {
    await fc.assert(
      fc.property(anySent, fc.integer({ min: 2001, max: 2099 }).filter(year => year % 4 !== 0), fc.constantFrom('29', '30', '31'), (sent, year, dayOfMonth) => {
        // Early March, so that the end of February is within the week before.
        const now = new Date(Date.UTC(year, 2, 2, 12));
        expect(read({ ...fieldsOf({ ...sent, now }), offset: '0', day: `${year}-02-${dayOfMonth}` }, now)).toEqual({ message: 'Pick a day of the last week.' });
      })
    );
  });

  it('is refused with a time zone that does not exist', async () => {
    await refusesField('offset', () => fc.oneof(beyond(-720, 840).map(String), fc.string({ minLength: 1 }).filter(text => !/^-?\d+$/.test(text))), 'Your browser gave a time zone that does not exist.');
  });

  it('says so when the time zone was not sent', async () => {
    await refusesField('offset', () => fc.constant(''), 'Your browser did not send its time zone. Reload the page and save again.');
    expect(readLog(new FormData(), log, new Date())).toEqual({ message: 'Your browser did not send its time zone. Reload the page and save again.' });
  });

  it('has sleep only from 0 to 24 hours, in quarters', async () => {
    const values = fc.oneof(beyond(0, 96).map(quarters => String(quarters / 4)), fc.tuple(fc.nat(23), fc.integer({ min: 1, max: 99 }).filter(part => part % 25 !== 0)).map(([hours, part]) => `${hours}.${String(part).padStart(2, '0')}`), notANumber);
    await refusesField('sleep', () => values, 'Enter your sleep in hours, from 0 to 24, in steps of a quarter.');
  });

  it('has exercise only in whole minutes, from 0 to 1440', async () => {
    const values = fc.oneof(beyond(0, 1440).map(String), fc.tuple(fc.nat(1439), fc.integer({ min: 1, max: 9 })).map(([minutes, part]) => `${minutes}.${part}`), notANumber);
    await refusesField('exercise', () => values, 'Enter your exercise in whole minutes, from 0 to 1440.');
  });
});

describe('the daily logs', () => {
  const dayAt = (after: number) => daysAfter('2000-01-01', after);
  const anyEntry = fc.record({ day: fc.nat(5).map(dayAt), sleepMinutes: anyMinutes, exerciseMinutes: anyMinutes, utcOffsetMinutes: anyOffset });

  it('are one for each day, which the last one sent replaces except for its time zone, latest day first', async () => {
    await forSome(fc.array(fc.record({ entry: anyEntry, isOther: fc.boolean() }), { maxLength: 10 }), async sent => {
      const users = [await newUser(), await newUser()];
      const kept = [new Map<string, DailyLog>(), new Map<string, DailyLog>()];
      for (const { entry, isOther } of sent) {
        const who = Number(isOther);
        await saveLog(db, log, users[who]!, entry);
        kept[who]!.set(entry.day, { ...entry, utcOffsetMinutes: kept[who]!.get(entry.day)?.utcOffsetMinutes ?? entry.utcOffsetMinutes });
      }
      for (const [who, userId] of users.entries()) expect(await logsOf(db, log, userId)).toEqual([...kept[who]!.values()].toSorted((a, b) => b.day.localeCompare(a.day)));
    }, 10);
  });

  it('belong to the user they are saved for, whatever else the log carries', async () => {
    await forSome(anyEntry, async entry => {
      const [userId, other] = [await newUser(), await newUser()];
      const carrying = { ...entry, userId: other };
      for (const sent of [carrying, carrying]) await saveLog(db, log, userId, sent);
      expect(await logsOf(db, log, userId)).toEqual([entry]);
      expect(await logsOf(db, log, other)).toEqual([]);
    });
  });

  it('leave what was logged out of the log lines when they can’t be stored', async () => {
    const userId = await newUser();
    // Long enough that neither comes up by chance in an id or a time.
    const secret = fc.integer({ min: 100_000_000, max: 2_000_000_000 });
    await forSome(fc.tuple(secret, secret), async ([sleepMinutes, exerciseMinutes]) => {
      const err: unknown = await saveLog(db, log, userId, { day: '2000-01-01', sleepMinutes, exerciseMinutes, utcOffsetMinutes: 0 }).catch((thrown: unknown) => thrown);
      log.error({ err }, 'Failed');
      const line = logs.lines().at(-1)!;
      expect(line).toMatchObject({ err: { query: expect.stringContaining('insert into "daily_logs"'), cause: { constraint: 'daily_logs_ranges' } } });
      expect(JSON.stringify(line)).not.toContain(String(sleepMinutes));
      expect(JSON.stringify(line)).not.toContain(String(exerciseMinutes));
      expect((line.err as { stack: string }).stack).toContain('at ');
    });
  });

  it('are never stored out of range', async () => {
    const userId = await newUser();
    const broken = [...pastBounds('sleepMinutes', 0, 1440), ...pastBounds('exerciseMinutes', 0, 1440), ...pastBounds('utcOffsetMinutes', -720, 840)];
    await refusesEach(change => saveLog(db, log, userId, { day: '2000-01-01', sleepMinutes: 1, exerciseMinutes: 1, utcOffsetMinutes: 0, ...change }), broken, 'daily_logs_ranges');
    expect(await db.$count(dailyLogs, eq(dailyLogs.userId, userId))).toBe(0);
  });
});
