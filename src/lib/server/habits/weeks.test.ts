import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dayOf, daysAfter, weeklyHabits } from './weeks.js';

const DAY = 24 * 3_600_000;
const anyTime = fc.date({ min: new Date('1990-01-01'), max: new Date('2100-01-01'), noInvalidDate: true });
const anyDay = anyTime.map(time => time.toISOString().slice(0, 10));
const anyCount = fc.integer({ min: -1000, max: 1000 });

describe('the days', () => {
  it('moves a day by as many days as asked, over the ends of months and years', async () => {
    await fc.assert(
      fc.property(anyDay, anyCount, anyCount, (day, count, more) => {
        const moved = daysAfter(day, count);
        expect(moved).toMatch(/^\d{4}-\d\d-\d\d$/);
        expect(Date.parse(moved) - Date.parse(day)).toBe(count * DAY);
        expect(daysAfter(moved, more)).toBe(daysAfter(day, count + more));
      })
    );
  });

  it('turns to the next day at midnight where the clock is', async () => {
    await fc.assert(
      fc.property(anyDay, fc.integer({ min: -720, max: 840 }), fc.nat(DAY - 1), (day, offset, into) => {
        const midnight = Date.parse(day) - offset * 60_000;
        expect(dayOf(new Date(midnight + into), offset)).toBe(day);
        expect(dayOf(new Date(midnight - 1), offset)).toBe(daysAfter(day, -1));
        expect(dayOf(new Date(Date.parse(day) + into))).toBe(day);
      })
    );
  });
});

describe('the habits of the weeks', () => {
  const anyLog = fc.record({ after: fc.integer({ min: -20, max: 120 }), sleepMinutes: fc.integer({ min: 0, max: 1440 }), exerciseMinutes: fc.integer({ min: 0, max: 1440 }) });

  it('averages the logged days of each week from the start up to the last one, whatever the order of the logs', async () => {
    await fc.assert(
      fc.property(anyDay, fc.uniqueArray(anyLog, { selector: ({ after }) => after }), fc.integer({ min: 0, max: 16 }), (start, made, lastWeek) => {
        const logs = made.map(({ after, ...minutes }) => ({ day: daysAfter(start, after), ...minutes }));
        const weeks = weeklyHabits(start, logs, lastWeek);
        const inWeek = (week: number) => made.filter(({ after }) => after >= week * 7 && after < (week + 1) * 7);
        const logged = Array.from({ length: lastWeek + 1 }, (_, week) => week).filter(week => inWeek(week).length > 0);
        expect(weeks.map(({ week }) => week)).toEqual(logged);
        for (const { week, days, sleepMinutes, exerciseMinutes } of weeks) {
          const own = inWeek(week);
          expect(days).toBe(own.length);
          expect(sleepMinutes * days).toBeCloseTo(own.reduce((sum, log) => sum + log.sleepMinutes, 0));
          expect(exerciseMinutes * days).toBeCloseTo(own.reduce((sum, log) => sum + log.exerciseMinutes, 0));
        }
        expect(weeklyHabits(start, logs.toReversed(), lastWeek)).toEqual(weeks);
      })
    );
  });
});
