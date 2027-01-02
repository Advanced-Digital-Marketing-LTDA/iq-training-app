import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CHECK_TYPES, checkQuestion, type CheckType } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { drawQuestions, isSealed, planCheck, type PlannedQuestion, questionCount } from './plan.js';
import { captureLogs } from '../testing/log-capture.js';
import type { TakenCheck } from './schedule.js';

const AREAS: Record<string, CheckType[]> = {
  patterns: ['figure-sequence', 'odd-one-out'],
  numbers: ['missing-operator', 'balance-puzzle'],
  spatial: ['shape-assembly', 'cube-net'],
  logic: ['rule-testing', 'analogy']
};
const areaOf = ({ type }: PlannedQuestion) => Object.keys(AREAS).find(area => AREAS[area]!.includes(type));
const count = (plan: PlannedQuestion[], type: CheckType) => plan.filter(question => question.type === type).length;

const anyAbility = fc.option(fc.double({ min: -3, max: 14, noNaN: true }));
const anyWeekly = fc.integer({ min: 1, max: 35 }).map((week): TakenCheck => ({ week, isLong: false }));
const anyMiddle = fc.tuple(fc.constantFrom(6, 18, 30), fc.nat(3)).map(([from, late]) => from + late).map((week): TakenCheck => ({ week, isLong: true }));
/** The one of week 36 can be made up for in any later week. */
const anyMain = fc.oneof(fc.constant(0), fc.integer({ min: 12, max: 15 }), fc.integer({ min: 24, max: 27 }), fc.integer({ min: 36, max: 50 })).map((week): TakenCheck => ({ week, isLong: true }));
const anyCheck = fc.oneof(anyWeekly, anyMiddle, anyMain);
const forAnyPlan = (checks: fc.Arbitrary<TakenCheck>, see: (plan: PlannedQuestion[], ability: number | null, check: TakenCheck) => void) =>
  fc.assert(fc.property(fc.string(), checks, anyAbility, (key, check, ability) => see(planCheck(createRandom(key), check, ability), ability, check)));

describe('the plan of a check', () => {
  it('of a week has five questions for each area, and none of a sealed type', async () => {
    await forAnyPlan(anyWeekly, plan => {
      expect(plan).toHaveLength(20);
      for (const [usual, sealed] of Object.values(AREAS)) expect([count(plan, usual!), count(plan, sealed!)]).toEqual([5, 0]);
      expect(plan.some(({ type }) => isSealed(type))).toBe(false);
    });
  });

  it.each([
    { name: 'in the middle has fifteen questions for each area, seven', checks: anyMiddle, total: 60, each: [8, 7] },
    { name: 'at the start or the end has twenty-five questions for each area, twelve', checks: anyMain, total: 100, each: [13, 12] }
  ])('$name of them of its sealed type', async ({ checks, total, each }) => {
    await forAnyPlan(checks, plan => {
      expect(plan).toHaveLength(total);
      for (const [usual, sealed] of Object.values(AREAS)) expect([count(plan, usual!), count(plan, sealed!)]).toEqual(each);
    });
  });

  it('has as many questions as the user is told before it starts', async () => {
    await forAnyPlan(anyCheck, (plan, _, check) => {
      expect(plan).toHaveLength(questionCount(check));
    });
  });

  it('covers the four areas in every four questions', async () => {
    await forAnyPlan(anyCheck, plan => {
      for (let i = 0; i < plan.length; i += 4) expect(new Set(plan.slice(i, i + 4).map(areaOf)).size).toBe(4);
    });
  });

  it('spreads over every level when nothing is known of the user', async () => {
    await fc.assert(
      fc.property(fc.string(), anyCheck, (key, check) => {
        const plan = planCheck(createRandom(key), check, null);
        for (const type of new Set(plan.map(question => question.type))) {
          const levels = plan.filter(question => question.type === type).map(({ level }) => level).sort((a, b) => a - b);
          expect([levels[0], levels.at(-1)]).toEqual([1, 10]);
          for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(3);
        }
      })
    );
  });

  it('stays within one level of a point half a level below what the user can do, as far as there are levels', async () => {
    await forAnyPlan(anyCheck, (plan, ability) => {
      if (ability === null) return;
      const middle = Math.min(Math.max(ability - 0.5, 2), 9);
      for (const type of new Set(plan.map(question => question.type))) {
        const levels = plan.filter(question => question.type === type).map(({ level }) => level).sort((a, b) => a - b);
        expect(levels).toEqual(levels.map((_, i) => Math.round(middle - 1 + (2 * i) / (levels.length - 1))));
      }
    });
  });

  it('has the levels and types in no fixed order', async () => {
    // A level at the end of the range can be as few as 2 of the 15 questions of an area, so it takes many plans to see it come first.
    const anyKeys = fc.uniqueArray(fc.string({ minLength: 4 }), { minLength: 150, maxLength: 150 });
    await fc.assert(
      fc.property(anyKeys, fc.double({ min: 3, max: 9, noNaN: true }), (keys, ability) => {
        const firsts = keys.map(key => planCheck(createRandom(key), { week: 6, isLong: true }, ability)[0]!);
        expect(new Set(firsts.map(({ type }) => type)).size).toBeGreaterThan(5);
        expect(new Set(firsts.map(({ level }) => level)).size).toBe(3);
      }),
      { numRuns: 10 }
    );
  });

  it('is drawn without asking the same twice, also at the lowest levels, where few balance puzzles differ', async () => {
    const { logger } = captureLogs('web', { LOG_LEVEL: 'warn' });
    const seeds: number[] = [];
    await fc.assert(
      fc.property(fc.string(), anyMain, fc.oneof(fc.constant(1), fc.double({ min: -3, max: 14, noNaN: true })), (key, check, ability) => {
        const random = createRandom(key);
        const plan = planCheck(random, check, ability);
        const drawn = drawQuestions(logger, random, plan);
        expect(drawn.map(({ type, level }) => ({ type, level }))).toEqual(plan);
        const questions = drawn.map(({ type, level, seed }) => checkQuestion(logger, type, level, seed));
        expect(new Set(questions.map(({ type, prompt }) => JSON.stringify([type, prompt]))).size).toBe(plan.length);
        expect(drawn.map(({ optionCount }) => optionCount)).toEqual(questions.map(({ options }) => options.length));
        for (const { seed } of drawn) expect(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 32, String(seed)).toBe(true);
        seeds.push(...drawn.map(({ seed }) => seed));
      }),
      { numRuns: 30 }
    );
    expect(Math.max(...seeds)).toBeGreaterThan(2 ** 31);
  });

  it('seals one of the two check types of each area', () => {
    for (const [usual, sealed] of Object.values(AREAS)) expect([isSealed(usual!), isSealed(sealed!)]).toEqual([false, true]);
    expect(Object.values(AREAS).flat().toSorted()).toEqual(CHECK_TYPES.toSorted());
  });
});
