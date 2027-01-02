import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { AREA_NAMES, AREAS, areaOf } from './areas.js';
import { CHECK_TYPES, PRACTICE_TYPES, type QuestionType } from './index.js';

const every: readonly QuestionType[] = [...PRACTICE_TYPES, ...CHECK_TYPES];

describe('the areas', () => {
  it('share out every practice type and every check type, each to one area', () => {
    const areas = Object.values(AREAS);
    expect(areas.flatMap(({ practice }) => [...practice]).toSorted()).toEqual(PRACTICE_TYPES.toSorted());
    expect(areas.flatMap(({ usual, sealed }) => [usual, sealed]).toSorted()).toEqual(CHECK_TYPES.toSorted());
  });

  it('are found for each of their types, and for nothing else', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.constantFrom(...every), fc.string()), asked => {
        const listing = AREA_NAMES.filter(name => [...AREAS[name].practice, AREAS[name].usual, AREAS[name].sealed].some(type => type === asked));
        if (listing.length === 0) expect(() => areaOf(asked as QuestionType)).toThrow(`No area for "${asked}"`);
        else expect([areaOf(asked as QuestionType)]).toEqual(listing);
      }),
      { numRuns: 300 }
    );
  });
});
