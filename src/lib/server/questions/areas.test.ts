import { describe, expect, it } from 'vitest';
import { type AreaName, AREAS, areaOf } from './areas.js';
import { CHECK_TYPES, PRACTICE_TYPES, type QuestionType } from './index.js';

describe('the areas', () => {
  it('share out every practice type and every check type, each to one area', () => {
    const areas = Object.values(AREAS);
    expect(areas.flatMap(({ practice }) => [...practice]).toSorted()).toEqual(PRACTICE_TYPES.toSorted());
    expect(areas.flatMap(({ usual, sealed }) => [usual, sealed]).toSorted()).toEqual(CHECK_TYPES.toSorted());
  });

  it.each([
    ['grid-puzzle', 'patterns'],
    ['odd-one-out', 'patterns'],
    ['number-grid', 'numbers'],
    ['missing-operator', 'numbers'],
    ['paper-folding', 'spatial'],
    ['cube-net', 'spatial'],
    ['syllogism', 'logic'],
    ['rule-testing', 'logic']
  ] satisfies [QuestionType, AreaName][])('find %s in %s', (type, area) => {
    expect(areaOf(type)).toBe(area);
  });

  it('refuse a type that is in none of them', () => {
    expect(() => areaOf('riddle' as QuestionType)).toThrow('No area for "riddle"');
  });
});
