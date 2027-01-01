import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { localDay, sayDay, sayDuration, sayFullDay } from './words.js';

const DAY = 86_400_000;
const anyDay = fc.integer({ min: 0, max: 80_000 });
const isoOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
const partsOf = (said: string) => {
  const [, weekday, month, date] = /^(\w{3}), (\w{3}) (\d{1,2})$/.exec(said)!;
  return { weekday: weekday!, month: month!, date: Number(date) };
};

describe('the words of the log', () => {
  it('say a time in hours and minutes, to the nearest minute', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.double({ min: 0, max: 2000, noNaN: true }), fc.nat(40).map(hours => hours * 60)), minutes => {
        const [, hours, rest] = /^(?:(\d+) h)? ?(?:(\d+) min)?$/.exec(sayDuration(minutes))!;
        expect(Number(hours ?? 0) * 60 + Number(rest ?? 0)).toBe(Math.round(minutes));
        expect(Number(rest ?? 0)).toBeLessThan(60);
        // No part that is 0 is said, except when the whole time is.
        expect([hours, rest].includes('0') && Math.round(minutes) > 0).toBe(false);
      }),
      { numRuns: 500 }
    );
  });

  it('name a day by its weekday, month and date, and in full with its year', async () => {
    await fc.assert(
      fc.property(anyDay, anyDay, (day, other) => {
        const [date, otherDate] = [new Date(day * DAY), new Date(other * DAY)];
        const [said, otherSaid] = [partsOf(sayDay(isoOf(day))), partsOf(sayDay(isoOf(other)))];
        expect(said.date).toBe(date.getUTCDate());
        expect(said.month === otherSaid.month).toBe(date.getUTCMonth() === otherDate.getUTCMonth());
        expect(said.weekday === otherSaid.weekday).toBe(date.getUTCDay() === otherDate.getUTCDay());
        expect(sayFullDay(isoOf(day))).toBe(`${said.month} ${said.date}, ${date.getUTCFullYear()}`);
      })
    );
  });

  it('take the day from the clock of the user, at any time of it', async () => {
    const moment = fc.record({ year: fc.integer({ min: 2000, max: 2200 }), month: fc.nat(11), date: fc.integer({ min: 1, max: 28 }), hour: fc.nat(23), minute: fc.nat(59) });
    await fc.assert(
      fc.property(moment, ({ year, month, date, hour, minute }) => {
        const two = (part: number) => String(part).padStart(2, '0');
        expect(localDay(new Date(year, month, date, hour, minute))).toBe(`${year}-${two(month + 1)}-${two(date)}`);
      })
    );
  });
});
