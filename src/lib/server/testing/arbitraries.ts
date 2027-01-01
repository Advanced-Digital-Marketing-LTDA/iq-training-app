import * as fc from 'fast-check';

/** Any number that is not a whole number from min to max. */
export const notWholeFrom = (min: number, max: number) =>
  fc.oneof(
    fc.integer({ min: min - 1000, max: min - 1 }),
    fc.integer({ min: max + 1, max: max + 1000 }),
    fc.double({ noNaN: true }).filter(value => !Number.isInteger(value)),
    fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY)
  );
