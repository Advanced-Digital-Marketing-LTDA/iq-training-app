import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CHECK_TYPES, type CheckType } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { isSealed, planCheck, type PlannedQuestion } from './plan.js';

const AREAS: Record<string, CheckType[]> = {
  patterns: ['figure-sequence', 'odd-one-out'],
  numbers: ['missing-operator', 'balance-puzzle'],
  spatial: ['shape-assembly', 'cube-net'],
  logic: ['rule-testing', 'analogy']
};
const areaOf = ({ type }: PlannedQuestion) => Object.keys(AREAS).find(area => AREAS[area]!.includes(type));
const count = (plan: PlannedQuestion[], type: CheckType) => plan.filter(question => question.type === type).length;

const anyAbility = fc.option(fc.double({ min: -3, max: 14, noNaN: true }));
const forAnyPlan = (isLong: boolean, check: (plan: PlannedQuestion[], ability: number | null) => void) =>
  fc.assert(fc.property(fc.string(), anyAbility, (key, ability) => check(planCheck(createRandom(key), isLong, ability), ability)));

describe('the plan of a check', () => {
  it('of a week has five questions for each area, and none of a sealed type', async () => {
    await forAnyPlan(false, plan => {
      expect(plan).toHaveLength(20);
      for (const [usual, sealed] of Object.values(AREAS)) expect([count(plan, usual!), count(plan, sealed!)]).toEqual([5, 0]);
      expect(plan.some(({ type }) => isSealed(type))).toBe(false);
    });
  });

  it('that is long has fifteen questions for each area, seven of them of its sealed type', async () => {
    await forAnyPlan(true, plan => {
      expect(plan).toHaveLength(60);
      for (const [usual, sealed] of Object.values(AREAS)) expect([count(plan, usual!), count(plan, sealed!)]).toEqual([8, 7]);
    });
  });

  it('covers the four areas in every four questions', async () => {
    await forAnyPlan(true, plan => {
      for (let i = 0; i < plan.length; i += 4) expect(new Set(plan.slice(i, i + 4).map(areaOf)).size).toBe(4);
    });
  });

  it('spreads over every level when nothing is known of the user', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.boolean(), (key, isLong) => {
        const plan = planCheck(createRandom(key), isLong, null);
        for (const type of new Set(plan.map(question => question.type))) {
          const levels = plan.filter(question => question.type === type).map(({ level }) => level).sort((a, b) => a - b);
          expect([levels[0], levels.at(-1)]).toEqual([1, 10]);
          for (let i = 1; i < levels.length; i++) expect(levels[i]! - levels[i - 1]!).toBeLessThanOrEqual(3);
        }
      })
    );
  });

  it('stays within two levels of what the user can do, as far as there are levels', async () => {
    await forAnyPlan(false, (plan, ability) => {
      if (ability === null) return;
      const middle = Math.min(Math.max(ability, 3), 8);
      for (const area of Object.keys(AREAS)) {
        const levels = plan.filter(question => areaOf(question) === area).map(({ level }) => level).sort((a, b) => a - b);
        expect(levels).toEqual([-2, -1, 0, 1, 2].map(step => Math.round(middle + step)));
      }
    });
  });

  it('has the levels and types in no fixed order, and seeds that differ', () => {
    const plans = Array.from({ length: 50 }, (_, i) => planCheck(createRandom(`plan ${i}`), true, 6));
    expect(new Set(plans.map(plan => plan[0]!.type)).size).toBeGreaterThan(5);
    expect(new Set(plans.map(plan => plan[0]!.level)).size).toBe(5);
    const seeds = plans.flatMap(plan => plan.map(({ seed }) => seed));
    expect(new Set(seeds).size).toBeGreaterThan(seeds.length - 5);
    expect(Math.min(...seeds)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...seeds)).toBeGreaterThan(2 ** 31);
    expect(Math.max(...seeds)).toBeLessThan(2 ** 32);
  });

  it('seals one of the two check types of each area', () => {
    expect(new Set(CHECK_TYPES.filter(isSealed))).toEqual(new Set(['odd-one-out', 'balance-puzzle', 'cube-net', 'analogy']));
  });
});
