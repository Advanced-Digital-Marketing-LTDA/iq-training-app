import { describe, expect, it } from 'vitest';
import { exerciseOn } from './rotation.js';

const day = (count: number) => count * 24 * 3_600_000;

describe('the exercise of a day', () => {
  it('changes every two weeks from the first check on', () => {
    const inWeeks = Array.from({ length: 12 }, (_, week) => exerciseOn(day(week * 7 + 3), 1));
    const [a, b] = ['n-back', 'relational'];
    expect(inWeeks).toEqual([a, a, b, b, a, a, b, b, a, a, b, b]);
    expect([exerciseOn(0, 1), exerciseOn(day(14) - 1, 1), exerciseOn(day(14), 1)]).toEqual([a, a, b]);
  });

  it('is the other one for every second user', () => {
    for (const at of [0, 13, 14, 60]) {
      const inTurn = [1, 2, 3, 4].map(place => exerciseOn(day(at), place));
      expect(new Set(inTurn.slice(0, 2)).size).toBe(2);
      expect(inTurn.slice(2)).toEqual(inTurn.slice(0, 2));
    }
  });
});
