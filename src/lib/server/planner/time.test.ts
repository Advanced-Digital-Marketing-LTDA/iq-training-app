import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSealed, planCheck } from '../checks/plan.js';
import { AREA_NAMES, type AreaName, AREAS, areaOf } from '../questions/areas.js';
import type { PracticeType } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { FIRST_STEP, levelAt, stepAfter } from '../practice/difficulty.js';
import { type AreaCheck, type AreaMinutes, gainingMost, isFlat, moveTime, planTime, PRACTICE_MINUTES, type PracticeAnswer } from './time.js';

const EVEN: AreaMinutes = { patterns: 7.5, numbers: 7.5, spatial: 7.5, logic: 7.5 };
const total = (minutes: AreaMinutes) => AREA_NAMES.reduce((sum, area) => sum + minutes[area], 0);
const weeks = (last: number) => Array.from({ length: last + 1 }, (_, week) => week);
const HOUR = 60 * 60 * 1000;
/** The time this many weeks after the first check. */
const at = (week: number) => new Date(Date.UTC(2027, 0, 4) + week * 7 * 24 * HOUR);
const anyArea = fc.constantFrom(...AREA_NAMES);

/** Checks in which every answer up to a level is right, and none above it. */
const sharp = (levelIn: (area: AreaName, week: number) => number, taken: readonly number[]): AreaCheck[] =>
  taken.map(week => ({
    week,
    finishedAt: at(week),
    answers: AREA_NAMES.flatMap(area => Array.from({ length: 10 }, (_, i) => ({ area, level: i + 1, isSealed: false, options: 5, isRight: i + 1 <= levelIn(area, week) })))
  }));
/** Practice in which every answer up to a level is right, and none above it: ten answers for each area, twice a week. */
const sharpPractice = (levelIn: (area: AreaName, week: number) => number, from: number, to: number): PracticeAnswer[] =>
  Array.from({ length: 2 * (to - from) }, (_, i) => from + i / 2 + 0.1).flatMap(week =>
    AREA_NAMES.flatMap(area =>
      Array.from({ length: 10 }, (_, i) => ({ area, type: AREAS[area].practice[0], level: i + 1, options: 6, isRight: i + 1 <= levelIn(area, week), answeredAt: at(week) }))
    )
  );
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
    expect(gainingMost(sharp(risingIn(area), weeks(4)), [])).toBe(area);
  });

  it('is compared with the other three, and counts the newest check', () => {
    const only = (from: number, level: number) => sharp((area, week) => (area === 'logic' && week > from ? level : 2), weeks(4));
    expect(gainingMost(only(0, 5), [])).toBeNull();
    // Compared with the average of all four, this lead would be within the error.
    expect(gainingMost(only(0, 7), [])).toBe('logic');
    expect(gainingMost(only(3, 10), [])).toBe('logic');
    expect(planTime(only(3, 10), []).reviews).toEqual([{ week: 4, to: 'logic', minutes: 4.5 }]);
  });

  it('is none when every area falls, though one falls less', () => {
    expect(gainingMost(sharp((area, week) => (week === 0 ? 9 : area === 'logic' ? 8 : 1), weeks(4)), [])).toBeNull();
  });

  it('is none when all rise alike, or when the difference is within the error', () => {
    expect(gainingMost(sharp((_, week) => (week > 0 ? 9 : 2), weeks(4)), [])).toBeNull();
    expect(gainingMost(sharp((area, week) => (area === 'logic' && week > 2 ? 3 : 2), weeks(4)), [])).toBeNull();
  });
});

describe('practice, as evidence of which area gains most', () => {
  // On its own, this lead in the checks is within the error.
  const slight = sharp((area, week) => (area === 'logic' && week > 0 ? 5 : 2), weeks(4));
  const rise = (area: AreaName, week: number) => (area === 'logic' ? 2 + 2 * week : 2);

  it('makes a lead clear that the checks alone leave open', () => {
    expect(gainingMost(slight, [])).toBeNull();
    expect(gainingMost(slight, sharpPractice(rise, 0, 4))).toBe('logic');
    expect(planTime(slight, sharpPractice(rise, 0, 4))).toEqual({ minutes: { patterns: 6, numbers: 6, spatial: 6, logic: 12 }, reviews: [{ week: 4, to: 'logic', minutes: 4.5 }] });
  });

  it.each(AREA_NAMES)('moves no time to %s when it gains most in practice but only as much as the others in the checks', area => {
    const practice = sharpPractice((each, week) => (each === area ? 2 + 2 * week : 2), 0, 4);
    expect(gainingMost(sharp(() => 5, weeks(4)), practice)).toBeNull();
    expect(gainingMost(sharp((_, week) => (week > 0 ? 5 : 3), weeks(4)), practice)).toBeNull();
  });

  it('moves no time to an area that gains in the checks and falls in practice, though the others fall more', () => {
    const checks = sharp((area, week) => (week === 0 ? 5 : area === 'logic' ? 6 : 1), weeks(4));
    expect(gainingMost(checks, [])).toBe('logic');
    expect(gainingMost(checks, sharpPractice((area, week) => (area === 'logic' ? 9 - 2 * week : 9 - 4 * week), 0, 4))).toBeNull();
  });

  it('moves no time to an area that falls in the checks, though the others fall more', () => {
    const falling = sharp((area, week) => (week === 0 ? 7 : area === 'logic' ? 6 : 3), weeks(4));
    expect(gainingMost(falling, sharpPractice((area, week) => (area === 'logic' ? 1 + 2.25 * week : 2), 0, 4))).toBeNull();
  });

  it('moves no time to an area that does not lead in the checks too', () => {
    expect(gainingMost(sharp((area, week) => (area === 'numbers' && week > 0 ? 4 : area === 'logic' && week > 0 ? 3 : 2), weeks(4)), sharpPractice(rise, 0, 4))).toBeNull();
  });

  it('can take a lead back that only the checks show', () => {
    const checks = sharp((area, week) => (area === 'logic' && week > 0 ? 7 : 2), weeks(4));
    expect(gainingMost(checks, [])).toBe('logic');
    expect(gainingMost(checks, sharpPractice(() => 5, 0, 4))).toBeNull();
  });

  it('says nothing before it goes on for more than a week', () => {
    const week = sharpPractice((area, at) => (area === 'logic' && at > 0.5 ? 10 : 2), 0, 1);
    expect(gainingMost(slight, week)).toBeNull();
  });

  it('says nothing when it covers less than half of the time since the first check', () => {
    const long = sharp((area, week) => (area === 'logic' && week > 0 ? 4 : 2), weeks(8));
    const sudden = (area: AreaName, week: number) => (area === 'logic' && week > 1 ? 10 : 2);
    expect(gainingMost(long, [])).toBeNull();
    const often = Array.from({ length: 10 }, () => sharpPractice(sudden, 0, 2)).flat();
    expect(gainingMost(long, often)).toBeNull();
    expect(gainingMost(long, sharpPractice(sudden, 0, 6))).toBe('logic');
  });

  it('is measured by when it was answered, in whatever order it comes', () => {
    const practice = sharpPractice(rise, 0, 4);
    expect(gainingMost(slight, practice.toReversed())).toBe('logic');
    // The third week begins after 2 weeks, but the time between the answers of the first and the third is what counts.
    const once = (level: (area: AreaName) => number, when: number) => sharpPractice(level, 0, 1).map(answer => ({ ...answer, answeredAt: at(when) }));
    const until = (when: number) => [...once(() => 2, 0), ...once(() => 2, 0.9), ...once(area => (area === 'logic' ? 10 : 2), when)];
    expect(gainingMost(slight, until(2.2))).toBeNull();
    expect(gainingMost(slight, until(2.9))).toBe('logic');
  });

  it('counts as a gain in the time it took, and less surely the shorter that was', () => {
    // The gain of half the weeks stands for as much again in the other half.
    const early = (area: AreaName, week: number) => (area === 'logic' ? 2 + 3 * week : 2);
    expect(gainingMost(slight, sharpPractice(early, 0, 3))).toBe('logic');
    expect(gainingMost(slight, sharpPractice(early, 2, 4))).toBeNull();
  });

  it('counts only up to the check that the time is looked at with', () => {
    const later = sharpPractice((area, week) => rise(area, week - 4), 4, 8);
    expect(gainingMost(slight, later)).toBe('logic');
    const before = sharpPractice(rise, 0, 4);
    const none = { minutes: EVEN, reviews: [{ week: 4, to: null, minutes: 0 }] };
    expect(planTime(slight, later)).toEqual(none);
    expect(planTime(slight, [...before, ...later])).toEqual(planTime(slight, before));
  });

  it('allows for one type of an area being harder than the other', () => {
    // In the later weeks, only the easier of the two types comes.
    const easier = sharpPractice(() => 5, 0, 4).map(answer => {
      const type = AREAS[answer.area].practice.at(answer.area === 'logic' && answer.answeredAt > at(2) ? 1 : 0)!;
      return { ...answer, type, isRight: answer.level <= (type === 'ordering' ? 7 : 5) };
    });
    expect(gainingMost(slight, easier)).toBeNull();
  });

  describe('of several types', () => {
    const [first, second] = AREAS.logic.practice;
    // An area can have any number of types, so this borrows the name of one more.
    const third = 'paper-folding';
    type LevelIn = (area: AreaName, week: number) => number;
    const still: LevelIn = area => (area === 'logic' ? 5 : 2);
    /** Practice of one type, with each answer given this many times. */
    const of = (type: PracticeType, levelIn: LevelIn, from: number, times = 1): PracticeAnswer[] =>
      Array.from({ length: times }, () => sharpPractice(levelIn, from, 4).map(answer => ({ ...answer, type }))).flat();
    /** Two types all the time, and a third from week 1 on that is this many levels easier in logic. */
    const withThird = (levelIn: LevelIn, easier: number) => [
      ...of(first, levelIn, 0),
      ...of(second, levelIn, 0),
      ...of(third, (area, week) => levelIn(area, week) + (area === 'logic' ? easier : 0), 1, 3)
    ];

    it.each([-4, 0, 4])('finds the same area when a type that starts midway is %s levels easier', easier => {
      expect(gainingMost(slight, withThird(rise, easier))).toBe('logic');
      expect(gainingMost(slight, withThird(() => 5, easier))).toBeNull();
    });

    it('counts each of them, whichever one shows the gain', () => {
      const both = [...of(first, still, 0), ...of(second, still, 0)];
      expect(gainingMost(slight, both)).toBeNull();
      expect(gainingMost(slight, [...both, ...of(third, rise, 1, 3)])).toBe('logic');
      expect(gainingMost(slight, [...of(first, rise, 0, 3), ...of(second, still, 0), ...of(third, still, 1)])).toBe('logic');
    });

    it('is surer of a gain that two of them show than of one', () => {
      const slow: LevelIn = (area, week) => (area === 'logic' ? 2 + 0.5 * week : 2);
      expect(gainingMost(slight, of(first, slow, 0))).toBeNull();
      expect(gainingMost(slight, [...of(first, slow, 0), ...of(second, slow, 0)])).toBe('logic');
    });

    it('counts the one with more answers for more', () => {
      expect(gainingMost(slight, [...of(first, still, 0, 10), ...of(second, rise, 0)])).toBeNull();
      expect(gainingMost(slight, [...of(first, still, 0), ...of(second, rise, 0, 10)])).toBe('logic');
    });

    it('takes the gain of a type that started later as the pace of all the weeks', () => {
      expect(gainingMost(slight, of(first, (area, week) => (area === 'logic' ? 1 + week : 2), 1))).toBe('logic');
    });
  });
});

describe('the time for each area', () => {
  it('is the same for all until the check of week 4', () => {
    expect(planTime([], [])).toEqual({ minutes: EVEN, reviews: [] });
    expect(planTime(sharp(risingIn('numbers'), weeks(3)), [])).toEqual({ minutes: EVEN, reviews: [] });
  });

  it('is looked at again in weeks 4 and 8, and not between or after', () => {
    const plan = planTime(sharp(risingIn('numbers'), weeks(4)), []);
    expect(plan).toEqual({ minutes: { patterns: 6, numbers: 12, spatial: 6, logic: 6 }, reviews: [{ week: 4, to: 'numbers', minutes: 4.5 }] });
    expect(planTime(sharp(risingIn('numbers'), weeks(7)), [])).toEqual(plan);
    const later = { minutes: { patterns: 4.5, numbers: 16.5, spatial: 4.5, logic: 4.5 }, reviews: [...plan.reviews, { week: 8, to: 'numbers', minutes: 4.5 }] };
    expect(planTime(sharp(risingIn('numbers'), weeks(8)), [])).toEqual(later);
    expect(planTime(sharp(risingIn('numbers'), weeks(12)), [])).toEqual(later);
  });

  it('stays the same when no area gains clearly more, and says that it was looked at', () => {
    expect(planTime(sharp(() => 5, weeks(4)), [])).toEqual({ minutes: EVEN, reviews: [{ week: 4, to: null, minutes: 0 }] });
  });

  it('is looked at with the next check when one was missed, and once when that serves for both weeks', () => {
    const reviewed = (taken: number[]) => planTime(sharp(() => 5, taken), []).reviews.map(({ week }) => week);
    expect(reviewed([0, 1, 5, 6])).toEqual([5]);
    expect(reviewed([0, 1, 6, 8])).toEqual([6, 8]);
    expect(reviewed([0, 1, 9, 10])).toEqual([9]);
  });

  it('never changes by a check taken later than the one it was looked at with', () => {
    const late = (area: AreaName, week: number) => (area === 'logic' && week > 4 ? 10 : risingIn('patterns')(area, week));
    expect(planTime(sharp(late, weeks(7)), [])).toEqual(planTime(sharp(late, weeks(4)), []));
  });
});

/** The checks of a simulated user with the questions the app plans, who gains these points in every area over 12 weeks. */
const startOf = (key: string) => 3 + (Number(key) % 5);
function simulate(key: string, points: number | ((area: AreaName) => number), last: number, start = startOf(key)): AreaCheck[] {
  const gain = typeof points === 'number' ? () => points : points;
  const random = createRandom(`simulated user ${key}`);
  const chance = () => random.int(0, 999_999) / 1_000_000;
  return weeks(last).map(week => {
    const abilityIn = (area: AreaName) => start + (gain(area) / 10) * (week / 12);
    const known = AREA_NAMES.reduce((sum, area) => sum + abilityIn(area), 0) / AREA_NAMES.length;
    const answers = planCheck(random, { week, isLong: week % 6 === 0 }, week === 0 ? null : known).map(({ type, level }) => ({
      area: areaOf(type),
      level,
      isSealed: isSealed(type),
      options: 5,
      isRight: chance() < 1 / (1 + Math.exp(level - abilityIn(areaOf(type)))) || chance() < 0.2
    }));
    return { week, finishedAt: at(week), answers };
  });
}

/** The mixed problems of the same user: 25 a week for each area, at the levels the app would ask. */
function simulatePractice(key: string, points: (area: AreaName) => number, last: number, start: number): PracticeAnswer[] {
  const random = createRandom(`practising user ${key}`);
  const chance = () => random.int(0, 999_999) / 1_000_000;
  return AREA_NAMES.flatMap(area => {
    const { practice } = AREAS[area];
    const steps = practice.map(() => FIRST_STEP);
    return Array.from({ length: 25 * last }, (_, i) => {
      const week = i / 25;
      const t = i % practice.length;
      const level = levelAt(steps[t]!);
      const isRight = chance() < 1 / (1 + Math.exp(level - start - (points(area) / 10) * (week / 12))) || chance() < 1 / 6;
      steps[t] = stepAfter(steps[t]!, isRight);
      return { area, type: practice[t]!, level, options: 6, isRight, answeredAt: at(week) };
    });
  });
}

describe('simulated users', () => {
  const users = Array.from({ length: 300 }, (_, i) => String(i));

  it.each([4, 8])('who gain the same in every area seldom get time moved in week %s', { timeout: 180_000 }, week => {
    const some = users.slice(0, 120);
    const moved = some.filter(user => gainingMost(simulate(user, 10, week), simulatePractice(user, () => 10, week, startOf(user))) !== null);
    // In a separate run of 1,000 users it moved for 14 of 100 by the checks alone, and practice makes it rarer. The limit is two standard errors of these 120 users above that.
    expect(moved.length / some.length).toBeLessThan(0.2);
  });

  it('who gain 10 points in every area, but 50 in the exercises of one area by repeating them, seldom get time moved to it', { timeout: 180_000 }, () => {
    const some = users.slice(0, 100);
    const repeated = (area: AreaName) => (area === 'patterns' ? 50 : 10);
    const moved = some.filter(user => gainingMost(simulate(user, 10, 8), simulatePractice(user, repeated, 8, startOf(user))) === 'patterns');
    // In a separate run of 300 users it is 24 of 100: the ones in whose checks that area leads by chance. The limit is two standard errors of these 100 users above that.
    expect(moved.length / some.length).toBeLessThan(0.33);
  });

  it('who are on course for 40 points in one area get time moved to it in week 8, far more often than by the checks alone', { timeout: 180_000 }, () => {
    const some = users.slice(0, 80);
    const points = (area: AreaName) => (area === 'numbers' ? 40 : 0);
    const share = (practiceOf: (user: string) => PracticeAnswer[]) => some.filter(user => gainingMost(simulate(user, points, 8), practiceOf(user)) === 'numbers').length / some.length;
    // In separate runs of 300 users with differing areas, it is 85 of 100 with practice and 55 without.
    const withPractice = share(user => simulatePractice(user, points, 8, startOf(user)));
    expect(withPractice).toBeGreaterThan(0.77);
    expect(withPractice - share(() => [])).toBeGreaterThan(0.1);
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
