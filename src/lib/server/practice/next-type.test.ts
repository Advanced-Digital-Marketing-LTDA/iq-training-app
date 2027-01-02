import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AreaMinutes } from '../planner/time.js';
import { AREA_NAMES, areaOf, AREAS } from '../questions/areas.js';
import { PRACTICE_TYPES } from '../questions/index.js';
import { nextType, type PracticeType, type Practiced } from './next-type.js';

const EVEN: AreaMinutes = { patterns: 7.5, numbers: 7.5, spatial: 7.5, logic: 7.5 };

/** The types practiced in order, when each is chosen from the ones before it and takes this long. */
function practise(count: number, picks: (options: number) => number, minutes = EVEN, timeOf: (type: PracticeType) => number = () => 1000): PracticeType[] {
  const practiced = new Map<PracticeType, Practiced>();
  return Array.from({ length: count }, (_, i) => {
    const type = nextType(practiced, minutes, items => items[picks(items.length)]!);
    practiced.set(type, { spentMs: (practiced.get(type)?.spentMs ?? 0) + timeOf(type), lastId: i + 1 });
    return type;
  });
}

/** Choices from a list of any numbers. */
const picksFrom = (numbers: readonly number[]) => {
  let used = 0;
  return (options: number) => numbers[used++ % numbers.length]! % options;
};
const anyPicks = fc.array(fc.nat(), { minLength: 1, maxLength: 50 }).map(picksFrom);
const anyMinutes = fc.tuple(...AREA_NAMES.map(() => fc.integer({ min: 6, max: 36 }))).map(([patterns, numbers, spatial, logic]): AreaMinutes => ({ patterns: patterns!, numbers: numbers!, spatial: spatial!, logic: logic! }));

describe('the next question type', () => {
  it('covers all four areas in every four questions while they get the same time and take the same time', async () => {
    await fc.assert(
      fc.property(anyPicks, picks => {
        const areas = practise(40, picks).map(areaOf);
        for (let i = 0; i < areas.length; i += 4) expect(new Set(areas.slice(i, i + 4)).size).toBe(4);
      })
    );
  });

  it('gives each area its planned share of the time, however long its questions take', async () => {
    const anyTimes = fc.array(fc.integer({ min: 10_000, max: 120_000 }), { minLength: PRACTICE_TYPES.length, maxLength: PRACTICE_TYPES.length });
    await fc.assert(
      fc.property(anyPicks, anyMinutes, anyTimes, (picks, minutes, times) => {
        const timeOf = (type: PracticeType) => times[PRACTICE_TYPES.indexOf(type)]!;
        const done = practise(400, picks, minutes, timeOf);
        const spent = (types: readonly PracticeType[]) => types.reduce((sum, type) => sum + timeOf(type), 0);
        const planned = AREA_NAMES.reduce((sum, area) => sum + minutes[area], 0);
        // No area is ever further ahead of another than one of its own questions.
        for (const area of AREA_NAMES) {
          const share = spent(done.filter(type => areaOf(type) === area)) / spent(done);
          expect(Math.abs(share - minutes[area] / planned)).toBeLessThan(0.05);
        }
      })
    );
  });

  it('takes turns between all the types of one area', async () => {
    await fc.assert(
      fc.property(anyPicks, anyMinutes, (picks, minutes) => {
        const done = practise(48, picks, minutes);
        for (const area of AREA_NAMES) {
          const own = done.filter(type => areaOf(type) === area);
          const types = AREAS[area].practice.length;
          for (let i = types; i <= own.length; i++) expect(new Set(own.slice(i - types, i)).size).toBe(types);
        }
      })
    );
  });

  it('can start with any area, and with any type of it', () => {
    const starts = AREA_NAMES.flatMap((_, area) =>
      PRACTICE_TYPES.map((_, type) => {
        // The first pick is among the areas, and the next among the types of the one that was picked.
        const picks = [area, type];
        return practise(1, options => picks.shift()! % options)[0]!;
      })
    );
    expect(new Set(starts)).toEqual(new Set(PRACTICE_TYPES));
    expect(new Set(starts.map(areaOf))).toEqual(new Set(AREA_NAMES));
  });
});
