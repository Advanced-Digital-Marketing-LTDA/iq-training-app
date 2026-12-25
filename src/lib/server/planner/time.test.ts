import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSealed, planCheck } from '../checks/plan.js';
import { AREA_NAMES, type AreaName, areaOf } from '../questions/areas.js';
import { createRandom } from '../questions/random.js';
import { type AreaCheck, type AreaMinutes, gainingMost, isFlat, moveTime, planTime, PRACTICE_MINUTES } from './time.js';

const EVEN: AreaMinutes = { patterns: 7.5, numbers: 7.5, spatial: 7.5, logic: 7.5 };
const total = (minutes: AreaMinutes) => AREA_NAMES.reduce((sum, area) => sum + minutes[area], 0);
const weeks = (last: number) => Array.from({ length: last + 1 }, (_, week) => week);
const anyArea = fc.constantFrom(...AREA_NAMES);

/** Checks in which every answer up to a level is right, and none above it. */
const sharp = (levelIn: (area: AreaName, week: number) => number, taken: readonly number[]): AreaCheck[] =>
  taken.map(week => ({
    week,
    answers: AREA_NAMES.flatMap(area => Array.from({ length: 10 }, (_, i) => ({ area, level: i + 1, isSealed: false, options: 5, isRight: i + 1 <= levelIn(area, week) })))
  }));
const risingIn = (rising: AreaName, from = 0) => (area: AreaName, week: number) => (area === rising && week > from ? 9 : 2);

describe('moving time to an area', () => {
  it('always leaves the same total, moves up to 5 minutes and leaves every area at least a tenth', async () => {
    await fc.assert(
      fc.property(fc.array(anyArea, { maxLength: 12 }), moves => {
        let minutes = EVEN;
        for (const to of moves) {
          const next = moveTime(minutes, to);
          expect(total(next)).toBe(PRACTICE_MINUTES);
          const moved = next[to] - minutes[to];
          expect(moved).toBeGreaterThanOrEqual(0);
          expect(moved).toBeLessThanOrEqual(5);
          for (const area of AREA_NAMES) {
            expect(next[area]).toBeGreaterThanOrEqual(PRACTICE_MINUTES / 10);
            if (area !== to) expect(next[area]).toBeLessThanOrEqual(minutes[area]);
          }
          minutes = next;
        }
      })
    );
  });

  it('takes the same from each of the others, and less from one that is near its least', () => {
    expect(moveTime(EVEN, 'spatial')).toEqual({ patterns: 6, numbers: 6, spatial: 12, logic: 6 });
    expect(moveTime({ patterns: 4, numbers: 3, spatial: 12, logic: 11 }, 'spatial')).toEqual({ patterns: 3, numbers: 3, spatial: 14.5, logic: 9.5 });
  });
});

describe('the area that gains most', () => {
  it.each(AREA_NAMES)('is %s when only it rises, by more than the error', area => {
    expect(gainingMost(sharp(risingIn(area), weeks(4)))).toBe(area);
  });

  it('is compared with the other three, and counts the newest check', () => {
    const only = (from: number, level: number) => sharp((area, week) => (area === 'logic' && week > from ? level : 2), weeks(4));
    expect(gainingMost(only(0, 5))).toBeNull();
    // Compared with the average of all four, this lead would be within the error.
    expect(gainingMost(only(0, 7))).toBe('logic');
    expect(gainingMost(only(3, 10))).toBe('logic');
    expect(planTime(only(3, 10)).reviews).toEqual([{ week: 4, to: 'logic', minutes: 4.5 }]);
  });

  it('is none when every area falls, though one falls less', () => {
    expect(gainingMost(sharp((area, week) => (week === 0 ? 9 : area === 'logic' ? 8 : 1), weeks(4)))).toBeNull();
  });

  it('is none when all rise alike, or when the difference is within the error', () => {
    expect(gainingMost(sharp((_, week) => (week > 0 ? 9 : 2), weeks(4)))).toBeNull();
    expect(gainingMost(sharp((area, week) => (area === 'logic' && week > 2 ? 3 : 2), weeks(4)))).toBeNull();
  });
});

describe('the time for each area', () => {
  it('is the same for all until the check of week 4', () => {
    expect(planTime([])).toEqual({ minutes: EVEN, reviews: [] });
    expect(planTime(sharp(risingIn('numbers'), weeks(3)))).toEqual({ minutes: EVEN, reviews: [] });
  });

  it('is looked at again in weeks 4 and 8, and not between or after', () => {
    const plan = planTime(sharp(risingIn('numbers'), weeks(4)));
    expect(plan).toEqual({ minutes: { patterns: 6, numbers: 12, spatial: 6, logic: 6 }, reviews: [{ week: 4, to: 'numbers', minutes: 4.5 }] });
    expect(planTime(sharp(risingIn('numbers'), weeks(7)))).toEqual(plan);
    const later = { minutes: { patterns: 4.5, numbers: 16.5, spatial: 4.5, logic: 4.5 }, reviews: [...plan.reviews, { week: 8, to: 'numbers', minutes: 4.5 }] };
    expect(planTime(sharp(risingIn('numbers'), weeks(8)))).toEqual(later);
    expect(planTime(sharp(risingIn('numbers'), weeks(12)))).toEqual(later);
  });

  it('stays the same when no area gains clearly more, and says that it was looked at', () => {
    expect(planTime(sharp(() => 5, weeks(4)))).toEqual({ minutes: EVEN, reviews: [{ week: 4, to: null, minutes: 0 }] });
  });

  it('is looked at with the next check when one was missed, and once when that serves for both weeks', () => {
    const reviewed = (taken: number[]) => planTime(sharp(() => 5, taken)).reviews.map(({ week }) => week);
    expect(reviewed([0, 1, 5, 6])).toEqual([5]);
    expect(reviewed([0, 1, 6, 8])).toEqual([6, 8]);
    expect(reviewed([0, 1, 9, 10])).toEqual([9]);
  });

  it('never changes by a check taken later than the one it was looked at with', () => {
    const late = (area: AreaName, week: number) => (area === 'logic' && week > 4 ? 10 : risingIn('patterns')(area, week));
    expect(planTime(sharp(late, weeks(7)))).toEqual(planTime(sharp(late, weeks(4))));
  });
});

/** The checks of a simulated user with the questions the app plans, who gains these points in every area over 12 weeks. */
function simulate(key: string, points: number, last: number, start = 3 + (Number(key) % 5)): AreaCheck[] {
  const random = createRandom(`simulated user ${key}`);
  const chance = () => random.int(0, 999_999) / 1_000_000;
  return weeks(last).map(week => {
    const ability = start + (points / 10) * (week / 12);
    const answers = planCheck(random, { week, isLong: week % 6 === 0 }, week === 0 ? null : ability).map(({ type, level }) => ({
      area: areaOf(type),
      level,
      isSealed: isSealed(type),
      options: 5,
      isRight: chance() < 1 / (1 + Math.exp(level - ability)) || chance() < 0.2
    }));
    return { week, answers };
  });
}

describe('simulated users', () => {
  const users = Array.from({ length: 300 }, (_, i) => String(i));

  it.each([4, 8])('who gain the same in every area seldom get time moved in week %s', { timeout: 180_000 }, week => {
    const some = users.slice(0, 120);
    const moved = some.filter(user => gainingMost(simulate(user, 10, week)) !== null);
    // In a separate run of 1,000 users it moves for 14 of 100. The limit is two standard errors of these 120 users above that.
    expect(moved.length / some.length).toBeLessThan(0.2);
  });

  it.each([2, 9])('who gain 10 points from level %s are seldom told that they stand still', { timeout: 180_000 }, start => {
    const some = users.slice(0, 150);
    expect(some.filter(user => isFlat(simulate(user, 10, 11, start))).length / some.length).toBeLessThanOrEqual(0.06);
  });

  it('who gain are seldom told that they stand still, and more often when they don’t gain', { timeout: 180_000 }, () => {
    const flat = (points: number, among: string[]) => among.filter(user => isFlat(simulate(user, points, 11))).length / among.length;
    expect(flat(10, users)).toBeLessThanOrEqual(0.06);
    // In a separate run of 1,000 users without a gain, 26 of 100 are told. The limit is just under two standard errors of these 150 users below that.
    expect(flat(0, users.slice(0, 150))).toBeGreaterThan(0.2);
  });
});

describe('standing still', () => {
  const flatAfter = (levelIn: (week: number) => number, last: number) => isFlat(sharp((_, week) => levelIn(week), weeks(last)));

  it('is not known before twelve checks', () => {
    expect(flatAfter(week => 9 - week / 2, 10)).toBe(false);
    expect(flatAfter(week => 9 - week / 2, 11)).toBe(true);
  });

  it('compares the last six checks with the six before them, and leaves out older ones', () => {
    expect(flatAfter(week => (week < 6 ? 3 : 6), 11)).toBe(false);
    expect(flatAfter(week => (week < 6 ? 6 : 3), 11)).toBe(true);
    // Of 13 checks, the one of week 6 still belongs to the earlier six.
    expect(flatAfter(week => (week === 6 ? 10 : 5), 12)).toBe(true);
    // Only the first check was high, and with 13 checks it no longer counts.
    expect(flatAfter(week => (week === 0 ? 10 : 5), 11)).toBe(true);
    expect(flatAfter(week => (week === 0 ? 10 : 5), 12)).toBe(false);
  });
});
