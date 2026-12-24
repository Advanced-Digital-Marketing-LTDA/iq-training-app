import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PRACTICE_TYPES } from '../questions/index.js';
import { type AreaName, areaOf, nextType, type PracticeType, RECENT } from './next-type.js';

/** The types practiced in order, when each is chosen from the ones before it. */
function practise(count: number, picks: (options: number) => number): PracticeType[] {
  const done: PracticeType[] = [];
  while (done.length < count) done.push(nextType(done.toReversed().slice(0, RECENT), done.length, items => items[picks(items.length)]!));
  return done;
}

/** Choices from a list of any numbers. */
const picksFrom = (numbers: readonly number[]) => {
  let used = 0;
  return (options: number) => numbers[used++ % numbers.length]! % options;
};
const anyPicks = fc.array(fc.nat(), { minLength: 1, maxLength: 50 }).map(picksFrom);

describe('the next question type', () => {
  it('covers all four areas in every four questions', async () => {
    await fc.assert(
      fc.property(anyPicks, picks => {
        const areas = practise(40, picks).map(areaOf);
        for (let i = 0; i < areas.length; i += 4) expect(new Set(areas.slice(i, i + 4)).size).toBe(4);
      })
    );
  });

  it('takes turns between the types of one area', async () => {
    await fc.assert(
      fc.property(anyPicks, picks => {
        const done = practise(48, picks);
        for (const area of ['numbers', 'spatial', 'logic'] satisfies AreaName[]) {
          const own = done.filter(type => areaOf(type) === area);
          for (let i = 1; i < own.length; i++) expect(own[i]).not.toBe(own[i - 1]);
        }
      })
    );
  });

  it('can start with any area, and reaches every practice type', () => {
    const starts = [0, 1, 2, 3].map(first => areaOf(practise(1, options => first % options)[0]!));
    expect(new Set(starts)).toEqual(new Set(['patterns', 'numbers', 'spatial', 'logic']));
    expect(new Set(practise(8, () => 0))).toEqual(new Set(PRACTICE_TYPES));
  });

  it('refuses a stored type that belongs to no area', () => {
    expect(() => areaOf('cube-net' as PracticeType)).toThrow('No practice area for "cube-net"');
  });
});
