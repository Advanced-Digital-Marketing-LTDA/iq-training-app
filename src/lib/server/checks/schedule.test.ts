import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nextCheck, type TakenCheck } from './schedule.js';

/** The checks of a user who comes back in these weeks and takes the check when there is one. */
function take(weeks: number[]): TakenCheck[] {
  const taken: TakenCheck[] = [];
  for (const week of weeks) {
    const next = nextCheck(week, taken);
    if (next?.week === week) taken.push(next);
  }
  return taken;
}
const longWeeks = (taken: TakenCheck[]) => taken.filter(({ isLong }) => isLong).map(({ week }) => week);
const everyWeek = Array.from({ length: 30 }, (_, week) => week);
const anyWeeks = fc.uniqueArray(fc.integer({ min: 1, max: 40 })).map(weeks => [0, ...weeks.sort((a, b) => a - b)]);

describe('the next check', () => {
  it('comes once a week for twelve weeks, and is long in weeks 0, 6 and 12', () => {
    const taken = take(everyWeek);
    expect(taken.map(({ week }) => week)).toEqual(everyWeek.slice(0, 13));
    expect(longWeeks(taken)).toEqual([0, 6, 12]);
    expect(nextCheck(12, taken)).toBeNull();
    expect(nextCheck(29, taken)).toBeNull();
  });

  it('is the one of next week when this week’s is taken', () => {
    expect(nextCheck(3, take([0, 1, 2, 3]))).toEqual({ week: 4, isLong: false });
    expect(nextCheck(5, take([0, 5]))).toEqual({ week: 6, isLong: true });
  });

  it('is long as soon as a missed long check can be made up for', () => {
    expect(longWeeks(take([0, 5, 8, 9, 14, 15]))).toEqual([0, 8, 14]);
    expect(take([0, 5, 8, 9, 14, 15]).map(({ week }) => week)).toEqual([0, 5, 8, 9, 14]);
  });

  it('is not long when a missed long check would come close to the next one', () => {
    expect(longWeeks(take([0, 9, 12]))).toEqual([0, 9, 12]);
    expect(longWeeks(take([0, 10, 11, 12]))).toEqual([0, 12]);
    expect(longWeeks(take([0, 40]))).toEqual([0, 40]);
  });

  it('is long at most three times, first in week 0 and never twice for the same long week', async () => {
    await fc.assert(
      fc.property(anyWeeks, weeks => {
        const long = longWeeks(take(weeks));
        expect(long[0]).toBe(0);
        const periods = long.map(week => [0, 6, 12].filter(start => start <= week).length);
        expect(new Set(periods).size).toBe(long.length);
        expect(long).toEqual([weeks.find(week => week >= 0), weeks.find(week => week >= 6 && week <= 9), weeks.find(week => week >= 12)].filter(week => week !== undefined));
      })
    );
  });

  it('is never in the past or in a week that has one', async () => {
    await fc.assert(
      fc.property(anyWeeks, fc.nat(5), (weeks, later) => {
        const taken = take(weeks);
        const now = weeks.at(-1)! + later;
        const next = nextCheck(now, taken);
        if (!next) return;
        expect(next.week).toBeGreaterThanOrEqual(now);
        expect(taken.map(({ week }) => week)).not.toContain(next.week);
      })
    );
  });
});
