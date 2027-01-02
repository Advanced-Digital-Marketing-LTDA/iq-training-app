import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { numbersNear } from './numbers.js';
import { placeAnswer } from './question.js';
import { createRandom } from './random.js';

const key = fc.string();
const count = fc.integer({ min: 1, max: 5 });

describe('numbersNear', () => {
  it('gives as many different wrong whole numbers as asked, whatever the mistakes', async () => {
    await fc.assert(
      fc.property(key, count, fc.nat(500), fc.array(fc.integer({ min: -20, max: 600 }), { maxLength: 4 }), (name, wanted, extra, mistakes) => {
        const answer = wanted + extra;
        const wrong = numbersNear(createRandom(name), answer, [answer, ...mistakes], wanted);
        expect(new Set([...wrong, answer]).size).toBe(wanted + 1);
        expect(wrong).toHaveLength(wanted);
        expect(wrong.every(number => Number.isInteger(number) && number >= 0)).toBe(true);
      }),
      { numRuns: 1000 }
    );
  });

  it('offers a mistake that fits, in place of a number on its own side of the answer', async () => {
    await fc.assert(
      fc.property(key, count, fc.nat(500), fc.nat(), (name, wanted, extra, at) => {
        const answer = wanted + extra;
        const mistake = at % (2 * answer + 10);
        fc.pre(mistake !== answer);
        const without = numbersNear(createRandom(name), answer, [], wanted);
        const offered = numbersNear(createRandom(name), answer, [mistake], wanted);
        const below = (numbers: readonly number[]) => numbers.filter(number => number < answer).length;
        const fits = without.some(number => number < answer === mistake < answer);
        expect(offered.includes(mistake)).toBe(fits);
        expect(below(offered)).toBe(below(without));
        expect(offered.filter(number => !without.includes(number))).toEqual(fits && !without.includes(mistake) ? [mistake] : []);
      }),
      { numRuns: 1000 }
    );
  });

  it('stays near the answer, and points to it neither by its place in the order nor by always the same gaps', async () => {
    await fc.assert(
      fc.property(key, count, fc.integer({ min: 100, max: 600 }), (name, wanted, answer) => {
        const drawn = Array.from({ length: 100 }, (_, i) => numbersNear(createRandom(`${name} ${i}`), answer, [], wanted));
        for (const wrong of drawn) {
          expect(wrong).toEqual(wrong.toSorted((a, b) => a - b));
          for (const number of wrong) expect(Math.abs(number - answer)).toBeLessThanOrEqual(Math.max(wanted + 3, Math.ceil(answer / 3)));
        }
        // The answer is the smallest of the options in some draws, the largest in others, and everything between.
        expect(new Set(drawn.map(wrong => wrong.filter(number => number < answer).length)).size).toBe(wanted + 1);
        // Gaps wider than the numbers side by side.
        expect(drawn.some(wrong => wrong.some(number => Math.abs(number - answer) > wanted + 3))).toBe(true);
      }),
      { numRuns: 10 }
    );
  });

  it('refuses an answer that is not whole, or leaves too few numbers below it', async () => {
    const tooSmallOrBroken = count.chain(wanted =>
      fc.tuple(fc.constant(wanted), fc.oneof(fc.integer({ min: -1000, max: wanted - 1 }), fc.double().filter(answer => !Number.isInteger(answer))))
    );
    await fc.assert(
      fc.property(key, tooSmallOrBroken, (name, [wanted, answer]) => {
        expect(() => numbersNear(createRandom(name), answer, [], wanted)).toThrow(RangeError);
      })
    );
  });
});

describe('placeAnswer', () => {
  it('keeps every option once and points at the right one, or refuses and names the question', async () => {
    const number = fc.integer({ min: -5, max: 5 });
    const option = fc.oneof(number, fc.array(number, { minLength: 1, maxLength: 2 }), fc.constant(Number.NaN));
    await fc.assert(
      fc.property(key, option, fc.array(option, { maxLength: 5 }), (name, right, wrong) => {
        const all = [right, ...wrong];
        const repeats = new Set(all.map(value => JSON.stringify(value))).size < all.length;
        const place = () => placeAnswer(createRandom(name), right, wrong);
        if (repeats || Number.isNaN(right)) expect(place).toThrow(name);
        else {
          const { options, answer } = place();
          expect(options[answer]).toBe(right);
          expect(options.map(value => JSON.stringify(value)).sort()).toEqual(all.map(value => JSON.stringify(value)).sort());
        }
      })
    );
  });
});
