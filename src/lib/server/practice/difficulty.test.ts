import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MAX_LEVEL, MIN_LEVEL } from '../questions/index.js';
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

  it('spans every level, and starts in the middle', () => {
    expect([levelAt(0), levelAt(FIRST_STEP), levelAt(LAST_STEP)]).toEqual([1, 5, 10]);
  });

  it.each([-1, LAST_STEP + 1, 0.5, Number.NaN])('refuses step %s', bad => {
    expect(() => levelAt(bad)).toThrow(`Step ${bad} is not a whole number from 0 to ${LAST_STEP}`);
    expect(() => stepAfter(bad, true)).toThrow(`Step ${bad} is not a whole number from 0 to ${LAST_STEP}`);
  });

  it.each([5, 6, 7, 8, 9])('settles at 80%% correct for simulated users of ability %s, wherever they start', ability => {
    for (const start of [0, FIRST_STEP, LAST_STEP]) {
      const { right } = practise(ability, start, ability);
      expect(right, `from step ${start}`).toBeGreaterThan(0.785);
      expect(right, `from step ${start}`).toBeLessThan(0.815);
    }
  });

  it('gives a stronger simulated user harder questions', () => {
    const levels = [5, 6, 7, 8, 9].map(ability => practise(ability, FIRST_STEP, ability).level);
    for (const [i, level] of levels.slice(1).entries()) expect(level).toBeGreaterThan(levels[i]! + 0.5);
  });
});
