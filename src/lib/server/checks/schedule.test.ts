import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isMain, nextCheck, type TakenCheck } from './schedule.js';

/** The checks of a user who comes back in these weeks and takes the check when there is one. The gain is clear in every check from a week on, or never. */
function take(weeks: number[], clearFrom = Number.POSITIVE_INFINITY): TakenCheck[] {
  const taken: TakenCheck[] = [];
  for (const week of weeks) {
    const next = nextCheck(week, taken, taken.length > 0 && taken.at(-1)!.week >= clearFrom);
    if (next?.week === week) taken.push(next);
  }
  return taken;
}
const longWeeks = (taken: TakenCheck[]) => taken.filter(({ isLong }) => isLong).map(({ week }) => week);
const everyWeek = Array.from({ length: 60 }, (_, week) => week);
const anyWeeks = fc.uniqueArray(fc.integer({ min: 1, max: 50 }), { maxLength: 50 }).map(weeks => [0, ...weeks.sort((a, b) => a - b)]);
const LONG = [0, 6, 12, 18, 24, 30, 36];

describe('the next check', () => {
  it('comes once a week for 36 weeks while no gain is clear, and is long every six weeks', () => {
    const taken = take(everyWeek);
    expect(taken.map(({ week }) => week)).toEqual(everyWeek.slice(0, 37));
    expect(longWeeks(taken)).toEqual(LONG);
    expect(nextCheck(36, taken, false)).toBeNull();
    expect(nextCheck(59, taken, false)).toBeNull();
  });

  it.each([
    [0, 12],
    [12, 12],
    [13, 18],
    [20, 24],
    [30, 30]
  ])('does not come any more once the gain is clear in a long check from week 12 on: clear from week %s, the last is in week %s', (clearFrom, last) => {
    expect(take(everyWeek, clearFrom).at(-1)).toEqual({ week: last, isLong: true });
  });

  it('is the one of next week when this week’s is taken', () => {
    expect(nextCheck(3, take([0, 1, 2, 3]), false)).toEqual({ week: 4, isLong: false });
    expect(nextCheck(5, take([0, 5]), false)).toEqual({ week: 6, isLong: true });
  });

  it('is long as soon as a missed long check can be made up for', () => {
    const taken = take([0, 5, 8, 9, 14, 15]);
    expect(longWeeks(taken)).toEqual([0, 8, 14]);
    expect(taken.map(({ week }) => week)).toEqual([0, 5, 8, 9, 14, 15]);
    // The one made up for ends the program just as well.
    expect(take([0, 5, 8, 9, 14, 15], 14).at(-1)).toEqual({ week: 14, isLong: true });
  });

  it('is not long when a missed long check would come close to the next one, unless none comes after', () => {
    expect(longWeeks(take([0, 9, 12]))).toEqual([0, 9, 12]);
    expect(longWeeks(take([0, 10, 11, 12]))).toEqual([0, 12]);
    expect(longWeeks(take([0, 16, 17, 18]))).toEqual([0, 18]);
    expect(longWeeks(take([0, 45]))).toEqual([0, 45]);
  });

  it('is long in week 0 and at most once for every six weeks', async () => {
    await fc.assert(
      fc.property(anyWeeks, weeks => {
        const within = LONG.map(from => weeks.find(week => week >= from && (from === 36 || week <= from + (from === 0 ? 0 : 3))));
        expect(longWeeks(take(weeks))).toEqual(within.filter(week => week !== undefined));
      })
    );
  });

  it('is never in the past or in a week that has one', async () => {
    await fc.assert(
      fc.property(anyWeeks, fc.nat(5), (weeks, later) => {
        const taken = take(weeks);
        const now = weeks.at(-1)! + later;
        const next = nextCheck(now, taken, false);
        if (!next) return;
        expect(next.week).toBeGreaterThanOrEqual(now);
        expect(taken.map(({ week }) => week)).not.toContain(next.week);
      })
    );
  });
});

describe('the checks that say the most', () => {
  it('are the long ones of every twelfth week, also when made up for later', () => {
    const main = (weeks: number[]) => take(weeks).filter(isMain).map(({ week }) => week);
    expect(main(everyWeek)).toEqual([0, 12, 24, 36]);
    expect(main([0, 7, 15, 20, 27, 32, 50])).toEqual([0, 15, 27, 50]);
  });
});
