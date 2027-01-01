import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cannotBeGuessed, draw, range } from './questions.js';

const LEVEL = fc.integer({ min: 1, max: 10 });

describe('cannotBeGuessed', () => {
  it('fails for a shortcut that finds the answer, and passes for one that says nothing', async () => {
    await fc.assert(
      fc.property(LEVEL, level => {
        const right = new Set(
          range(0, 199).map(seed => {
            const { prompt, options, answer } = draw('number-grid', level, seed);
            return JSON.stringify([prompt, options[answer]]);
          })
        );
        const oracle = (option: unknown, _: unknown, prompt: unknown) => Number(right.has(JSON.stringify([prompt, option])));
        expect(() => cannotBeGuessed('number-grid', level, { oracle }, 0.99)).toThrow(`number-grid level ${level}: oracle`);
        cannotBeGuessed('number-grid', level, { nothing: () => 0 }, 0.5);
      }),
      { numRuns: 3 }
    );
  });

  it('refuses a score that is not a number, which would never count as a hit', async () => {
    await fc.assert(
      fc.property(LEVEL, fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY), (level, score) => {
        expect(() => cannotBeGuessed('number-grid', level, { broken: () => score }, 1)).toThrow(`number-grid level ${level}: broken gave`);
      }),
      { numRuns: 10 }
    );
  });

  it('refuses to pass without a shortcut to try', async () => {
    await fc.assert(
      fc.property(LEVEL, level => {
        expect(() => cannotBeGuessed('number-grid', level, {}, 1)).toThrow(/no shortcuts/i);
      }),
      { numRuns: 5 }
    );
  });
});
