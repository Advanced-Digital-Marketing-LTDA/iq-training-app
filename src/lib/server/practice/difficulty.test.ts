import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_LEVEL, MIN_LEVEL } from '../questions/index.js';
import { notWholeFrom } from '../testing/arbitraries.js';
import { anySeed } from '../testing/questions.js';
import { createRandom } from '../questions/random.js';
import { FIRST_STEP, LAST_STEP, levelAt, stepAfter } from './difficulty.js';

const anyStep = fc.integer({ min: 0, max: LAST_STEP });

/** The share of right answers, and the mean level, of someone whose chance falls off smoothly around the level they can do half the time. */
function practise(ability: number, start: number, seed: number) {
  const SETTLING = 500;
  const ANSWERS = 6_000;
  const random = createRandom(`simulated user ${seed}`);
  let step = start;
  let right = 0;
  let levels = 0;
  for (let i = 0; i < SETTLING + ANSWERS; i++) {
    const level = levelAt(step);
    const isRight = random.int(1, 1_000_000) / 1_000_000 <= 1 / (1 + Math.exp(level - ability));
    if (i >= SETTLING) {
      right += Number(isRight);
      levels += level;
    }
    step = stepAfter(step, isRight);
  }
  return { right: right / ANSWERS, level: levels / ANSWERS };
}

describe('difficulty', () => {
  it('goes up one step after a right answer and down four after a wrong one, within its limits', async () => {
    await fc.assert(
      fc.property(anyStep, step => {
        expect(stepAfter(step, true)).toBe(step === LAST_STEP ? LAST_STEP : step + 1);
        expect(stepAfter(step, false)).toBe(step < 4 ? 0 : step - 4);
      })
    );
  });

  it('takes four right answers to reach the next level, and one wrong answer to lose it', async () => {
    await fc.assert(
      fc.property(anyStep, step => {
        const higher = [1, 2, 3, 4].reduce(at => stepAfter(at, true), step);
        expect(levelAt(higher)).toBe(Math.min(levelAt(step) + 1, MAX_LEVEL));
        expect(levelAt(stepAfter(step, false))).toBe(Math.max(levelAt(step) - 1, MIN_LEVEL));
      })
    );
  });

  it('passes through every level in order, and starts in the middle', () => {
    const levels = Array.from({ length: LAST_STEP + 1 }, (_, step) => levelAt(step));
    expect(levels).toEqual(levels.toSorted((a, b) => a - b));
    expect(new Set(levels)).toEqual(new Set(Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => MIN_LEVEL + i)));
    expect(levelAt(FIRST_STEP)).toBe(Math.floor((MIN_LEVEL + MAX_LEVEL) / 2));
  });

  it('refuses a step that is not one', async () => {
    await fc.assert(
      fc.property(notWholeFrom(0, LAST_STEP), fc.boolean(), (bad, isRight) => {
        expect(() => levelAt(bad)).toThrow(`Step ${bad} is not a whole number from 0 to ${LAST_STEP}`);
        expect(() => stepAfter(bad, isRight)).toThrow(`Step ${bad} is not a whole number from 0 to ${LAST_STEP}`);
      })
    );
  });

  it('settles at 80% correct for simulated users, wherever they start, and gives a stronger one harder questions', async () => {
    await fc.assert(
      fc.property(fc.double({ min: 5, max: 8, noNaN: true }), fc.double({ min: 1, max: 2, noNaN: true }), anyStep, anySeed, (ability, better, start, seed) => {
        const weaker = practise(ability, start, seed);
        const stronger = practise(ability + better, start, seed);
        for (const { right } of [weaker, stronger]) {
          expect(right).toBeGreaterThan(0.785);
          expect(right).toBeLessThan(0.815);
        }
        expect(stronger.level).toBeGreaterThan(weaker.level + 0.5);
      }),
      { numRuns: 20 }
    );
  });
});
