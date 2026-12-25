import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { dayOf, daysAfter, weeklyHabits } from './weeks.js';

const START = '2026-02-25';
const log = (day: string, sleepMinutes: number, exerciseMinutes: number) => ({ day, sleepMinutes, exerciseMinutes });

describe('the days', () => {
  it.each([
    [START, 4, '2026-03-01'],
    [START, -56, '2025-12-31'],
    ['2028-02-28', 1, '2028-02-29']
  ])('%s and %i days is %s', (day, count, other) => {
    expect(daysAfter(day, count)).toBe(other);
  });
});

describe('the day of a time', () => {
  it.each([
    [0, '2026-03-01'],
    [29, '2026-03-01'],
    [30, '2026-03-02'],
    [-1410, '2026-03-01'],
    [-1411, '2026-02-28']
  ])('at %i minutes from UTC is %s', (offset, day) => {
    expect(dayOf(new Date('2026-03-01T23:30:00Z'), offset)).toBe(day);
  });
});

describe('the habits of the weeks', () => {
  it('are averages over the logged days of each week from the start on', () => {
    const logs = [log('2026-02-24', 60, 600), log(START, 420, 0), log('2026-03-03', 481, 45), log('2026-03-04', 400, 10), log('2026-03-18', 300, 20)];
    expect(weeklyHabits(START, logs, 12)).toEqual([
      { week: 0, days: 2, sleepMinutes: 450.5, exerciseMinutes: 22.5 },
      { week: 1, days: 1, sleepMinutes: 400, exerciseMinutes: 10 },
      { week: 3, days: 1, sleepMinutes: 300, exerciseMinutes: 20 }
    ]);
    expect(weeklyHabits(START, logs, 2).map(({ week }) => week)).toEqual([0, 1]);
    expect(weeklyHabits(START, logs, 3).map(({ week }) => week)).toEqual([0, 1, 3]);
  });

  it('count every day in the program once, whatever the order of the logs', async () => {
    await fc.assert(
      fc.property(fc.uniqueArray(fc.integer({ min: -20, max: 120 })), offsets => {
        const logs = offsets.map(offset => log(daysAfter(START, offset), 400 + offset, offset + 20));
        const weeks = weeklyHabits(START, logs, 12);
        const inside = offsets.filter(offset => offset >= 0 && offset < 13 * 7);
        expect(weeks.reduce((sum, { days }) => sum + days, 0)).toBe(inside.length);
        expect(weeks.reduce((sum, { days, sleepMinutes }) => sum + days * sleepMinutes, 0)).toBeCloseTo(inside.reduce((sum, offset) => sum + 400 + offset, 0));
        expect(weeks.map(({ week }) => week)).toEqual([...new Set(inside.map(offset => Math.floor(offset / 7)))].toSorted((a, b) => a - b));
      })
    );
  });
});
