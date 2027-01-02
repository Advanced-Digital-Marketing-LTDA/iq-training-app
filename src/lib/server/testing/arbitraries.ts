import * as fc from 'fast-check';

/** Any number that is not a whole number from min to max. */
export const notWholeFrom = (min: number, max: number) =>
  fc.oneof(
    fc.integer({ min: min - 1000, max: min - 1 }),
    fc.integer({ min: max + 1, max: max + 1000 }),
    fc.double({ noNaN: true }).filter(value => !Number.isInteger(value)),
    fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY)
  );

/** Checks an async rule over generated values. Fewer runs than usual, for rules that work on the database. */
export const forSome = <T>(arbitrary: fc.Arbitrary<T>, check: (value: T) => Promise<unknown>, numRuns = 5) =>
  fc.assert(
    fc.asyncProperty(arbitrary, async value => {
      await check(value);
    }),
    { numRuns }
  );

/** A password that an account takes: 15 to 40 characters, at least 5 of them different. */
export const anyPassword = fc
  .tuple(fc.shuffledSubarray([...'abcdefgh'], { minLength: 5 }), fc.string({ unit: 'grapheme', minLength: 10, maxLength: 30 }))
  .map(([different, rest]) => different.join('') + rest);
