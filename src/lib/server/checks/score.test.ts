import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRandom } from '../questions/random.js';
import { isSealed, planCheck } from './plan.js';
import { type CheckAnswer, type ScoredCheck, trendOf } from './score.js';

const LONG_WEEKS = [0, 6, 12];
const WEEKS = Array.from({ length: 13 }, (_, week) => week);

/**
 * The checks of a simulated user, who knows an answer with a chance that falls off around their ability and otherwise picks any option.
 * `sealed` says how much harder the questions kept for long checks are than their level says.
 */
function simulate(key: string, abilityIn: (week: number) => number, weeks = WEEKS, sealed = 0): ScoredCheck[] {
  const random = createRandom(`simulated user ${key}`);
  const chance = () => random.int(0, 999_999) / 1_000_000;
  return weeks.map(week => {
    const ability = abilityIn(week);
    const answer = (level: number, isSealed: boolean, options: number): CheckAnswer => {
      const knows = chance() < 1 / (1 + Math.exp(level + (isSealed ? sealed : 0) - ability));
      return { level, isSealed, options, isRight: knows || chance() < 1 / options };
    };
    const ask = (count: number, isSealed: boolean) => Array.from({ length: count }, (_, i) => answer(week === 0 ? 1 + (i % 10) : Math.round(ability) - 2 + (i % 5), isSealed, 4 + (i % 4)));
    return { week, answers: week === 6 ? [...ask(32, false), ...ask(28, true)] : LONG_WEEKS.includes(week) ? [...ask(52, false), ...ask(48, true)] : ask(20, false) };
  });
}

const steady = (from: number, points: number) => (week: number) => from + (points / 10) * (week / 12);
const USERS = 40;
const users = Array.from({ length: USERS }, (_, i) => String(i));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

const anyKey = fc.string();
const anyAbility = fc.double({ min: 2, max: 9, noNaN: true });
const anyAnswers = (isRight: fc.Arbitrary<boolean>) => fc.array(fc.record({ level: fc.integer({ min: 1, max: 10 }), isSealed: fc.constant(false), options: fc.integer({ min: 4, max: 8 }), isRight }), { minLength: 1, maxLength: 30 });

describe('the trend over the checks', () => {
  it('refuses checks it can’t score, and answers that no ability explains', async () => {
    const anyCheck = fc.tuple(fc.integer({ min: 1, max: 30 }), anyAnswers(fc.boolean()));
    await fc.assert(
      fc.property(anyAnswers(fc.boolean()), anyCheck, fc.integer({ min: 1, max: 10 }), (answers, [week, later], level) => {
        const first = { week: 0, answers };
        expect(() => trendOf([])).toThrow('No checks to score');
        expect(() => trendOf([{ week, answers: later }])).toThrow('The checks must start in week 0 and go up');
        expect(() => trendOf([first, { week, answers: later }, { week, answers: later }])).toThrow('The checks must start in week 0 and go up');
        expect(() => trendOf([first, { week, answers: [] }])).toThrow(`The check of week ${week} has no answers`);
        // With one option, even someone who knows nothing picks the right one.
        expect(() => trendOf([{ week: 0, answers: [{ level, isSealed: false, options: 1, isRight: false }] }])).toThrow('No ability explains the answers');
      }),
      { numRuns: 10 }
    );
  });

  it('stays within bounds when every answer is the same, and tells of no gain', async () => {
    const uniform = fc.boolean().chain(isRight => fc.tuple(fc.constant(isRight), fc.integer({ min: 2, max: 4 }).map(count => Array.from({ length: 10 * count }, (_, i) => ({ level: 1 + (i % 10), isSealed: false, options: 5, isRight })))));
    await fc.assert(
      fc.property(uniform, fc.integer({ min: 1, max: 36 }), ([isRight, answers], week) => {
        const { ability, gain } = trendOf([{ week: 0, answers }, { week, answers }]);
        expect(isRight ? ability > 10 && ability < 14 : ability < 1 && ability > -3).toBe(true);
        expect(gain!.points).toBe(0);
        expect(gain!.low).toBeLessThan(-10);
        expect(gain!.high).toBeGreaterThan(10);
      }),
      { numRuns: 10 }
    );
  });

  it('has a range as far below 0 as above it when two checks have the same answers, and no gain after one check', async () => {
    await fc.assert(
      fc.property(anyKey, anyAbility, fc.integer({ min: 1, max: 36 }), (key, ability, week) => {
        const { answers } = simulate(key, () => ability, [0])[0]!;
        const { points, low, high } = trendOf([{ week: 0, answers }, { week, answers }]).gain!;
        expect(points).toBe(0);
        expect(low).toBe(-high);
        const one = trendOf([{ week: 0, answers }]);
        expect([one.gain, one.checks.map(check => check.points)]).toEqual([null, [0]]);
      }),
      { numRuns: 10 }
    );
  });

  it('never falls when a wrong answer in the last check turns right', async () => {
    await fc.assert(
      fc.property(anyKey, fc.nat(), (key, at) => {
        const checks = simulate(key, steady(5, 5), [0, 1]);
        const wrong = [...checks[1]!.answers.keys()].filter(i => !checks[1]!.answers[i]!.isRight);
        fc.pre(wrong.length > 0);
        const i = wrong[at % wrong.length]!;
        const base = trendOf(checks);
        const better = trendOf([checks[0]!, { week: 1, answers: checks[1]!.answers.with(i, { ...checks[1]!.answers[i]!, isRight: true }) }]);
        expect(better.ability).toBeGreaterThan(base.ability);
        expect(better.gain!.points).toBeGreaterThanOrEqual(base.gain!.points);
      }),
      { numRuns: 20 }
    );
  }, 180_000);

  it('gives the same result whatever order the answers of a check are in, and in whole points', async () => {
    await fc.assert(
      fc.property(anyKey, fc.string(), (key, order) => {
        const checks = simulate(key, steady(5, 10), [0, 1, 2]);
        const trend = trendOf([{ week: 0, answers: createRandom(order).shuffle(checks[0]!.answers) }, ...checks.slice(1)]);
        expect(trend.gain).toEqual(trendOf(checks).gain);
        for (const value of Object.values(trend.gain!)) expect(Number.isInteger(value)).toBe(true);
      }),
      { numRuns: 5 }
    );
  }, 180_000);

  it('leaves out nothing that matters', { timeout: 60_000 }, async () => {
    const anyAnswer = fc.record({ level: fc.integer({ min: 1, max: 10 }), isSealed: fc.boolean(), options: fc.integer({ min: 4, max: 8 }), isRight: fc.boolean() });
    const anyChecks = fc.array(fc.array(anyAnswer, { minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 3 }).map(all => all.map((answers, week) => ({ week, answers })));
    const steps = Array.from({ length: 86 }, (_, i) => -3 + i / 5);
    /** The mean ability at the end and the mean gain, with every start, end and offset weighed in full. */
    const inFull = (checks: ScoredCheck[]) => {
      const last = checks.at(-1)!.week;
      const answers = checks.flatMap(({ week, answers: ofWeek }) => ofWeek.map(answer => ({ ...answer, share: last === 0 ? 0 : week / last })));
      let [total, ability, gain] = [0, 0, 0];
      for (const start of steps) {
        for (const end of last === 0 ? [start] : steps) {
          for (let offset = -2; offset < 2.1; offset += 0.4) {
            const chance = answers.reduce((product, { level, isSealed, options, isRight, share }) => {
              const known = 1 / (1 + Math.exp(level - (start + (end - start) * share - (isSealed ? offset : 0))));
              const right = known + (1 - known) / options;
              return product * (isRight ? right : 1 - right);
            }, 1);
            total += chance;
            ability += chance * end;
            gain += chance * (end - start) * 10;
          }
        }
      }
      return { ability: ability / total, gain: gain / total };
    };
    await fc.assert(
      fc.property(anyChecks, checks => {
        const [full, trend] = [inFull(checks), trendOf(checks)];
        expect(Math.abs(trend.ability - full.ability)).toBeLessThan(0.01);
        if (trend.gain) expect(Math.abs(trend.gain.points - full.gain)).toBeLessThan(0.6);
      }),
      { numRuns: 25 }
    );
  });

  it('scores answers that contradict each other, however many there are', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 10 }), fc.integer({ min: 100, max: 600 }), fc.boolean(), (level, count, isRight) => {
        const many = (week: number, right: boolean) => ({ week, answers: Array.from({ length: count }, () => ({ level, isSealed: true, options: 5, isRight: right })) });
        const { ability, gain } = trendOf([many(0, isRight), many(6, !isRight), many(12, isRight)]);
        // The answers are the same at both ends, so there is no gain.
        expect(gain!.points).toBe(0);
        expect(ability).toBeGreaterThan(-3);
        expect(ability).toBeLessThan(14);
      }),
      { numRuns: 5 }
    );
  });

  it('recovers where a simulated user stands', () => {
    for (const ability of [3, 5.5, 8]) {
      const errors = users.map(user => trendOf(simulate(user, () => ability, [0])).ability - ability);
      expect(Math.abs(mean(errors))).toBeLessThan(0.15);
      expect(mean(errors.map(Math.abs))).toBeLessThan(0.6);
    }
  }, 180_000);

  it.each([
    { points: 0, sealed: 0 },
    { points: 20, sealed: 0 },
    { points: -10, sealed: 0 },
    { points: 10, sealed: 1.5 }
  ])('recovers a gain of $points points of simulated users within its range, with sealed questions $sealed levels off', ({ points, sealed }) => {
    // The average of fewer users is often off by more than the bias it is meant to show.
    const many = Array.from({ length: 2 * USERS }, (_, i) => String(i));
    const gains = many.map(user => trendOf(simulate(user, steady(5.5, points), WEEKS, sealed)).gain!);
    // The range is meant to hold the true gain 95 times out of 100.
    expect(gains.filter(({ low, high }) => low <= points && points <= high).length).toBeGreaterThanOrEqual(many.length * 0.88);
    expect(Math.abs(mean(gains.map(gain => gain.points)) - points)).toBeLessThan(1.5);
    // About 16.5 in runs of 250 users. With 60 questions in the first and last checks it is about 20.
    const width = mean(gains.map(({ low, high }) => high - low));
    expect(width).toBeGreaterThan(15.5);
    expect(width).toBeLessThan(18.5);
  }, 180_000);

  it('has range ends between the abilities it weighs, so they are not cut to steps of two points', () => {
    const ends = users.flatMap(user => {
      const { low, high } = trendOf(simulate(user, steady(5.5, 10), [0, 1])).gain!;
      return [low, high];
    });
    const odd = ends.filter(end => end % 2 !== 0).length / ends.length;
    expect(odd).toBeGreaterThan(0.3);
    expect(odd).toBeLessThan(0.7);
  }, 180_000);

  it('has a range that gets narrower with more checks', () => {
    const width = (weeks: number[]) => mean(users.slice(0, 20).map(user => trendOf(simulate(user, () => 5.5, weeks)).gain!).map(({ low, high }) => high - low));
    expect(width(WEEKS)).toBeLessThan(width([0, 12]));
    expect(width([0, 12])).toBeLessThan(width([0, 1]));
  }, 180_000);

  it('places each check on its own by the points above the start, with its range', () => {
    const jump = (week: number) => (week < 6 ? 4 : 7);
    const all = users.map(user => trendOf(simulate(user, jump, WEEKS, 1)).checks);
    expect(all[0]!.map(({ week }) => week)).toEqual(WEEKS);
    for (const checks of all) for (const { points, low, high } of checks) {
      expect(low).toBeLessThan(points);
      expect(points).toBeLessThan(high);
    }
    const inWeek = (week: number) => mean(all.map(checks => checks[week]!.points));
    // Between checks with the same questions, what the line makes of the start drops out.
    expect(Math.abs(inWeek(8) - inWeek(2) - 30)).toBeLessThan(3);
    expect(Math.abs(inWeek(12) - inWeek(0) - 30)).toBeLessThan(3);
    const widths = all[0]!.map(({ low, high }) => high - low);
    expect(widths[6]).toBeLessThan(widths[5]!);
  }, 180_000);

  it('gives each check a range that holds its true place, whether or not it has sealed questions', () => {
    const all = users.map(user => trendOf(simulate(user, () => 5.5, WEEKS, 1.5)).checks).flat();
    const holds = ({ low, high }: { low: number; high: number }) => Number(low <= 0 && 0 <= high);
    expect(mean(all.map(holds))).toBeGreaterThan(0.9);
    expect(mean(all.map(holds))).toBeLessThan(0.98);
    const inWeeks = (weeks: number[]) => mean(all.filter(({ week }) => weeks.includes(week)).map(({ points }) => points));
    expect(Math.abs(inWeeks([6]) - inWeeks([4, 5, 7, 8]))).toBeLessThan(2.5);
  }, 180_000);

  it('shows most gains of 10 points as clearly going up, with the questions the app would plan', () => {
    const rising = Array.from({ length: 60 }, (_, i) => {
      const random = createRandom(`rising user ${i}`);
      const chance = () => random.int(0, 999_999) / 1_000_000;
      const taken: ScoredCheck[] = [];
      let known: number | null = null;
      for (const week of WEEKS) {
        // The app estimates it anew for every check. Three times is enough here, and far faster.
        if ([1, 6, 12].includes(week)) known = trendOf(taken).ability;
        const ability = steady(3 + (i % 5), 10)(week);
        const plan = planCheck(random, { week, isLong: LONG_WEEKS.includes(week) }, known);
        taken.push({ week, answers: plan.map(({ type, level }) => ({ level, isSealed: isSealed(type), options: 5, isRight: chance() < 0.2 + 0.8 / (1 + Math.exp(level - ability)) })) });
      }
      return trendOf(taken).gain!.low > 0;
    });
    // In runs of 1,650 users it is 70 of 100. This is two standard errors below that, and well above the 44 of the plan with 60 questions at each end.
    expect(rising.filter(Boolean).length / rising.length).toBeGreaterThanOrEqual(0.58);
  }, 180_000);

  it.each([2, 8.5])('recovers the gain of simulated users who start at %s and get the questions the app would plan', from => {
    const gains = users.slice(0, 25).map(user => {
      const random = createRandom(`planned user ${user}`);
      const chance = () => random.int(0, 999_999) / 1_000_000;
      const taken: ScoredCheck[] = [];
      for (const week of [0, 1, 2, 3, 6, 9, 12]) {
        const ability = steady(from, 10)(week);
        const plan = planCheck(random, { week, isLong: LONG_WEEKS.includes(week) }, taken.length === 0 ? null : trendOf(taken).ability);
        const answers = plan.map(({ type, level }) => ({ level, isSealed: isSealed(type), options: 5, isRight: chance() < 0.2 + 0.8 / (1 + Math.exp(level - ability)) }));
        taken.push({ week, answers });
      }
      return trendOf(taken).gain!;
    });
    expect(gains.filter(({ low, high }) => low <= 10 && 10 <= high).length).toBeGreaterThanOrEqual(22);
    expect(Math.abs(mean(gains.map(({ points }) => points)) - 10)).toBeLessThan(4);
  }, 180_000);
});
