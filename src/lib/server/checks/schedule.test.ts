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
const anyWeeks = fc
  .oneof(
    fc.uniqueArray(fc.integer({ min: 1, max: 50 }), { maxLength: 50 }),
    // Someone who misses few weeks, which random picks of weeks seldom give.
    fc.uniqueArray(fc.integer({ min: 1, max: 50 }), { maxLength: 6 }).map(missed => Array.from({ length: 50 }, (_, i) => i + 1).filter(week => !missed.includes(week)))
  )
  .map(weeks => [0, ...weeks.sort((a, b) => a - b)]);
const anyClearFrom = fc.option(fc.nat(50), { nil: undefined });

/** The long checks of someone who comes in these weeks: one every six weeks, made up for within three weeks. The one of week 36 can be made up for any time. */
const longWeeksIn = (weeks: number[]) =>
  [0, 6, 12, 18, 24, 30, 36].map(from => ({ from, week: weeks.find(week => week >= from && (from === 36 || week <= from + (from === 0 ? 0 : 3))) })).filter(long => long.week !== undefined) as { from: number; week: number }[];

describe('the checks over the weeks', () => {
  it('are one in every week the user comes, long every six weeks, until a long one from week 12 on shows a clear gain or week 36 has its own', async () => {
    await fc.assert(
      fc.property(anyWeeks, anyClearFrom, (weeks, clearFrom) => {
        const long = longWeeksIn(weeks);
        const end = long.find(({ week }) => week >= 12 && (week >= (clearFrom ?? Number.POSITIVE_INFINITY) || week >= 36))?.week ?? Number.POSITIVE_INFINITY;
        const taken = take(weeks, clearFrom);
        expect(taken.map(({ week }) => week)).toEqual(weeks.filter(week => week <= end));
        expect(taken.filter(({ isLong }) => isLong).map(({ week }) => week)).toEqual(long.map(({ week }) => week).filter(week => week <= end));
      }),
      { numRuns: 500 }
    );
  });

  it('are never in the past or in a week that has one, and come next week once this week’s is taken', async () => {
    await fc.assert(
      fc.property(anyWeeks, fc.nat(5), (weeks, later) => {
        const taken = take(weeks);
        const now = taken.at(-1)!.week + later;
        const next = nextCheck(now, taken, false);
        if (next) expect(next.week).toBe(later === 0 ? now + 1 : now);
      })
    );
  });

  it('say the most when they are the long ones of every twelfth week, also when made up for later', async () => {
    await fc.assert(
      fc.property(anyWeeks, weeks => {
        expect(take(weeks).filter(isMain).map(({ week }) => week)).toEqual(longWeeksIn(weeks).filter(({ from }) => from % 12 === 0).map(({ week }) => week));
      })
    );
  });
});
