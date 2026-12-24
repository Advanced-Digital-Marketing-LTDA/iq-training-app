import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { numbersNear } from './numbers.js';
import { placeAnswer } from './question.js';
import { createRandom } from './random.js';

describe('numbersNear', () => {
  it('gives as many different wrong whole numbers as asked, whatever the mistakes', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.integer({ min: 1, max: 5 }), fc.nat(500), fc.array(fc.integer({ min: -20, max: 600 }), { maxLength: 4 }), (key, count, extra, mistakes) => {
        const answer = count + extra;
        const wrong = numbersNear(createRandom(key), answer, [answer, ...mistakes], count);
        expect(new Set([...wrong, answer]).size).toBe(count + 1);
        expect(wrong).toHaveLength(count);
        expect(wrong.every(number => Number.isInteger(number) && number >= 0)).toBe(true);
      }),
      { numRuns: 1000 }
    );
  });

  it.each([Number.NaN, 2.5, -20, 4])('refuses the answer %s, which leaves too few numbers below it', answer => {
    expect(() => numbersNear(createRandom('a'), answer, [], 5)).toThrow(RangeError);
  });
});

describe('placeAnswer', () => {
  it('refuses a right answer that is not a number', () => {
    expect(() => placeAnswer(createRandom('grid:2:9'), Number.NaN, [1, 2])).toThrow(/grid:2:9/);
  });

  it('refuses options that repeat, and names the question', () => {
    expect(() => placeAnswer(createRandom('grid:2:9'), [1, 2], [[3, 4], [1, 2]])).toThrow(/grid:2:9/);
    expect(() => placeAnswer(createRandom('grid:2:9'), 1, [2, 2])).toThrow(/grid:2:9/);
  });
});
