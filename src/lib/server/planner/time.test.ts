import * as fc from 'fast-check';
import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isSealed, planCheck } from '../checks/plan.js';
import { AREA_NAMES, type AreaName, AREAS, areaOf } from '../questions/areas.js';
import { PRACTICE_TYPES, type PracticeType } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { FIRST_STEP, levelAt, stepAfter } from '../practice/difficulty.js';
import { type AreaCheck, type AreaMinutes, gainingMost, isFlat, moveTime, planTime, PRACTICE_MINUTES, type PracticeAnswer } from './time.js';

const EVEN: AreaMinutes = { patterns: 7.5, numbers: 7.5, spatial: 7.5, logic: 7.5 };
const total = (minutes: AreaMinutes) => AREA_NAMES.reduce((sum, area) => sum + minutes[area], 0);
const weeks = (last: number) => Array.from({ length: last + 1 }, (_, week) => week);
const HOUR = 60 * 60 * 1000;
/** The time this many weeks after the first check. */
const FIRST_CHECK = randomInt(Date.UTC(2020, 0), Date.UTC(2100, 0));
const at = (week: number) => new Date(FIRST_CHECK + week * 7 * 24 * HOUR);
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
const risingIn = (rising: AreaName, from = 0, base = 2, high = 9) => (area: AreaName, week: number) => (area === rising && week > from ? high : base);

const anyLevel = fc.integer({ min: 1, max: 10 });
const property = <T>(arbitrary: fc.Arbitrary<T>, check: (value: T) => void, numRuns = 20) => fc.assert(fc.property(arbitrary, check), { numRuns });
/** A starting level and a slope for each area, as practice over some weeks might show them. */
const anyPace = fc.record(Object.fromEntries(AREA_NAMES.map(area => [area, fc.record({ from: anyLevel, slope: fc.integer({ min: -2, max: 2 }) })])) as Record<AreaName, fc.Arbitrary<{ from: number; slope: number }>>);
const paced = (pace: Record<AreaName, { from: number; slope: number }>) => (area: AreaName, week: number) => pace[area].from + pace[area].slope * week;

describe('moving time to an area', () => {
  it('always leaves the same total, moves up to 5 minutes, takes alike from the others and leaves every area at least a tenth', async () => {
    await property(
      fc.array(anyArea, { maxLength: 12 }),
      moves => {
        let minutes = EVEN;
        for (const to of moves) {
          const next = moveTime(minutes, to);
          expect(total(next)).toBe(PRACTICE_MINUTES);
          const moved = next[to] - minutes[to];
          expect(moved).toBeGreaterThanOrEqual(0);
          expect(moved).toBeLessThanOrEqual(5);
          const others = AREA_NAMES.filter(area => area !== to);
          if (others.some(area => minutes[area] > PRACTICE_MINUTES / 10)) expect(moved).toBeGreaterThan(0);
          const given = others.map(area => minutes[area] - next[area]);
          for (const [i, area] of others.entries()) {
            expect(next[area]).toBeGreaterThanOrEqual(PRACTICE_MINUTES / 10);
            expect(given[i]).toBeGreaterThanOrEqual(0);
            // Only an area that is down to its least gives less than the others.
            if (next[area] > PRACTICE_MINUTES / 10) expect(given[i]).toBe(Math.max(...given));
          }
          minutes = next;
        }
      },
      200
    );
  });
});

describe('the first move', () => {
  it('takes the same from each of the other areas, and more than nothing', () => {
    for (const to of AREA_NAMES) {
      const next = moveTime(EVEN, to);
      const given = AREA_NAMES.filter(area => area !== to).map(area => EVEN[area] - next[area]);
      expect(new Set(given).size).toBe(1);
      expect(given[0]).toBeGreaterThan(0);
    }
  });
});

describe('the area that gains most', () => {
  // A rise right after the first check looks smaller the longer the level then stays flat, so it takes 6 levels to stay beyond the error.
  const clearRise = fc.tuple(anyArea, fc.integer({ min: 1, max: 3 }), fc.integer({ min: 6, max: 7 }), fc.integer({ min: 4, max: 8 }), fc.integer({ min: 0, max: 2 }));

  it('is the one that clearly rises, and the time moves to it', async () => {
    await property(clearRise, ([area, base, rise, last, from]) => {
      const checks = sharp(risingIn(area, from, base, base + rise), weeks(last));
      expect(gainingMost(checks, [])).toBe(area);
      const [first] = planTime(checks, []).reviews;
      expect(first).toEqual({ week: 4, to: area, minutes: moveTime(EVEN, area)[area] - EVEN[area] });
    });
  });

  it('is none unless it gained in the checks, and more than each of the others there, whatever practice shows', async () => {
    const after = fc.record(Object.fromEntries(AREA_NAMES.map(area => [area, anyLevel])) as Record<AreaName, fc.Arbitrary<number>>);
    await property(
      fc.tuple(anyLevel, after, anyPace),
      ([before, ends, pace]) => {
        const best = gainingMost(sharp((area, week) => (week === 0 ? before : ends[area]), weeks(4)), sharpPractice(paced(pace), 0, 4));
        if (best === null) return;
        expect(ends[best]).toBeGreaterThan(before);
        for (const area of AREA_NAMES) if (area !== best) expect(ends[best]).toBeGreaterThan(ends[area]);
      },
      60
    );
  });

  it('is none when practice shows it falling, though the others fall more', async () => {
    await property(fc.tuple(anyArea, fc.integer({ min: 5, max: 9 })), ([rising, base]) => {
      const checks = sharp((area, week) => (week === 0 ? base : area === rising ? base + 1 : 1), weeks(4));
      expect(gainingMost(checks, sharpPractice((area, week) => (area === rising ? 9 - 2 * week : 9 - 4 * week), 0, 4))).toBeNull();
    });
  });
});

describe('practice, as evidence of which area gains most', () => {
  /** On its own, this lead in the checks is within the error. */
  const slight = (rising: AreaName) => sharp(risingIn(rising, 0, 2, 5), weeks(4));
  const rise = (rising: AreaName, slope = 2) => (area: AreaName, week: number) => (area === rising ? 2 + slope * week : 2);

  it('makes a lead clear that the checks alone leave open, and takes one back that they alone show', async () => {
    await property(fc.tuple(anyArea, fc.integer({ min: 3, max: 7 })), ([area, flat]) => {
      expect(gainingMost(slight(area), [])).toBeNull();
      expect(gainingMost(slight(area), sharpPractice(rise(area), 0, 4))).toBe(area);
      const clear = sharp(risingIn(area, 0, 2, 7), weeks(4));
      expect(gainingMost(clear, [])).toBe(area);
      expect(gainingMost(clear, sharpPractice(() => flat, 0, 4))).toBeNull();
    });
  });

  it('says nothing while it covers less than half of the time since the first check', async () => {
    const short = fc.integer({ min: 4, max: 8 }).chain(last => fc.tuple(fc.constant(last), fc.integer({ min: 1, max: Math.floor(last / 2) })));
    await property(
      fc.tuple(short, anyArea, fc.integer({ min: 2, max: 6 }), anyPace),
      ([[last, until], rising, high, pace]) => {
        const checks = sharp(risingIn(rising, 0, 2, 2 + high), weeks(last));
        const often = Array.from({ length: 3 }, () => sharpPractice(paced(pace), 0, until)).flat();
        expect(gainingMost(checks, often)).toBe(gainingMost(checks, []));
      },
      40
    );
  });

  it('is measured by when it was answered, not by how much of it there is', async () => {
    const once = (level: (area: AreaName) => number, when: number) => sharpPractice(level, 0, 1).map(answer => ({ ...answer, answeredAt: at(when) }));
    // The middle answers come in the first week, so only the last ones say how long the practice went on.
    const until = (rising: AreaName, when: number) => [...once(() => 2, 0), ...once(() => 2, 0.9), ...once(area => (area === rising ? 10 : 2), when)];
    await property(fc.tuple(anyArea, fc.double({ min: 1.1, max: 1.9, noNaN: true }), fc.double({ min: 2.9, max: 3.9, noNaN: true })), ([area, soon, late]) => {
      expect(gainingMost(slight(area), until(area, soon))).toBeNull();
      expect(gainingMost(slight(area), until(area, late))).toBe(area);
    });
  });

  it('is read the same in whatever order it comes', async () => {
    await property(
      fc.tuple(anyArea, anyPace, fc.string()),
      ([rising, pace, key]) => {
        const practice = sharpPractice(paced(pace), 0, 4);
        const mixed = createRandom(key).shuffle(practice);
        expect(planTime(slight(rising), mixed)).toEqual(planTime(slight(rising), practice));
      },
      15
    );
  });

  it('counts only up to the check that the time is looked at with', async () => {
    await property(fc.tuple(anyArea, anyPace, anyPace), ([rising, pace, after]) => {
      const before = sharpPractice(paced(pace), 0, 4);
      const later = sharpPractice((area, week) => paced(after)(area, week - 4), 4, 8);
      expect(planTime(slight(rising), [...before, ...later])).toEqual(planTime(slight(rising), before));
    });
  });

  describe('of several types', () => {
    const anyTwoTyped = fc.constantFrom(...AREA_NAMES.filter(area => AREAS[area].practice.length > 1));
    const still = (rising: AreaName) => (area: AreaName) => (area === rising ? 5 : 2);
    /** Practice of one type, with each answer given this many times. */
    const of = (type: PracticeType, levelIn: (area: AreaName, week: number) => number, from: number, times = 1): PracticeAnswer[] =>
      Array.from({ length: times }, () => sharpPractice(levelIn, from, 4).map(answer => ({ ...answer, type }))).flat();
    /** An area can have any number of types, so this borrows the name of one more. */
    const typesOf = (area: AreaName): PracticeType[] => [AREAS[area].practice[0]!, AREAS[area].practice[1]!, PRACTICE_TYPES.find(type => !(AREAS[area].practice as readonly string[]).includes(type))!];

    it('finds the same area when a type that starts midway is easier or harder', async () => {
      await property(fc.tuple(anyTwoTyped, fc.integer({ min: -4, max: 4 })), ([rising, easier]) => {
        const [first, second, third] = typesOf(rising) as [PracticeType, PracticeType, PracticeType];
        const withThird = (levelIn: (area: AreaName, week: number) => number) => [
          ...of(first, levelIn, 0),
          ...of(second, levelIn, 0),
          ...of(third, (area, week) => levelIn(area, week) + (area === rising ? easier : 0), 1, 3)
        ];
        expect(gainingMost(slight(rising), withThird(rise(rising)))).toBe(rising);
        expect(gainingMost(slight(rising), withThird(still(rising)))).toBeNull();
      });
    });

    it('counts each of them, whichever one shows the gain', async () => {
      await property(fc.tuple(anyTwoTyped, fc.nat(2)), ([rising, showing]) => {
        const practice = (gaining: number) => typesOf(rising).flatMap((type, i) => (i === gaining ? of(type, rise(rising), 0, 3) : of(type, still(rising), 0)));
        expect(gainingMost(slight(rising), practice(showing))).toBe(rising);
        expect(gainingMost(slight(rising), practice(-1))).toBeNull();
      });
    });

    it('is surer of a gain that two of them show than of one, and counts the one with more answers for more', async () => {
      await property(fc.tuple(anyTwoTyped, fc.integer({ min: 8, max: 12 })), ([rising, times]) => {
        const [first, second] = typesOf(rising) as [PracticeType, PracticeType];
        const slow = rise(rising, 0.5);
        expect(gainingMost(slight(rising), of(first, slow, 0))).toBeNull();
        expect(gainingMost(slight(rising), [...of(first, slow, 0), ...of(second, slow, 0)])).toBe(rising);
        expect(gainingMost(slight(rising), [...of(first, still(rising), 0, times), ...of(second, rise(rising), 0)])).toBeNull();
        expect(gainingMost(slight(rising), [...of(first, still(rising), 0), ...of(second, rise(rising), 0, times)])).toBe(rising);
      });
    });

    it('takes the gain of a type that started later as the pace of all the weeks', async () => {
      await property(anyTwoTyped, rising => {
        expect(gainingMost(slight(rising), of(typesOf(rising)[0]!, (area, week) => (area === rising ? 1 + week : 2), 1))).toBe(rising);
      });
    });

    it('is not fooled when only the easier type comes later', async () => {
      await property(anyTwoTyped, rising => {
        const easier = sharpPractice(() => 5, 0, 4).map(answer => {
          const type = AREAS[answer.area].practice.at(answer.area === rising && answer.answeredAt > at(2) ? 1 : 0)!;
          return { ...answer, type, isRight: answer.level <= (type === AREAS[rising].practice[1] ? 7 : 5) };
        });
        expect(gainingMost(slight(rising), easier)).toBeNull();
      });
    });
  });
});

describe('the time for each area', () => {
  const anyTaken = fc.uniqueArray(fc.integer({ min: 1, max: 12 }), { maxLength: 8 }).map(taken => [0, ...taken.sort((a, b) => a - b)]);
  const anyLevels = fc.array(fc.array(anyLevel, { minLength: 4, maxLength: 4 }), { minLength: 13, maxLength: 13 });
  const levelled = (levels: number[][]) => (area: AreaName, week: number) => levels[week]![AREA_NAMES.indexOf(area)]!;

  it('is looked at with the first check from week 4 on and the first from week 8 on, and with no other', async () => {
    await property(fc.tuple(anyTaken, anyLevel), ([taken, level]) => {
      const due = [...new Set([4, 8].map(from => taken.find(week => week >= from)))].filter(week => week !== undefined);
      const plan = planTime(sharp(() => level, taken), []);
      // No area gains more than another, so no time moves.
      expect(plan).toEqual({ minutes: EVEN, reviews: due.map(week => ({ week, to: null, minutes: 0 })) });
    });
  });

  it('is what the moves of the reviews make of even shares, and no later check changes an earlier review', async () => {
    await property(fc.tuple(anyLevels, anyTaken), ([levels, taken]) => {
      const checks = sharp(levelled(levels), taken);
      const plan = planTime(checks, []);
      const moved = plan.reviews.reduce((minutes, { to }) => (to ? moveTime(minutes, to) : minutes), EVEN);
      expect(plan.minutes).toEqual(moved);
      for (const count of taken.keys()) {
        const before = planTime(checks.slice(0, count + 1), []).reviews;
        expect(plan.reviews.slice(0, before.length)).toEqual(before);
      }
    }, 25);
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
  const anyHalf = fc.integer({ min: 2, max: 9 });
  const anyOlder = fc.array(anyHalf, { maxLength: 3 });

  it('is when the last six checks are lower than the six before them, whatever came earlier, and not known before twelve checks', async () => {
    await property(fc.tuple(anyOlder, anyHalf, anyHalf, fc.integer({ min: 1, max: 11 })), ([older, before, after, few]) => {
      const levels = [...older, ...new Array<number>(6).fill(before), ...new Array<number>(6).fill(after)];
      const checks = sharp((_, week) => levels[week]!, weeks(levels.length - 1));
      expect(isFlat(checks)).toBe(after < before);
      expect(isFlat(checks.slice(-few))).toBe(false);
    });
  });
});
