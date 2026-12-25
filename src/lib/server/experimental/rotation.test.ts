import { describe, expect, it } from 'vitest';
import { captureLogs } from '../testing/log-capture.js';
import { exerciseOn } from './rotation.js';

const { logger, lines } = captureLogs();

const turnOn = (msSinceFirstCheck: number, place: number) => exerciseOn(logger, msSinceFirstCheck, place);
const day = (count: number) => count * 24 * 3_600_000;

describe('the exercise of a day', () => {
  it('changes every two weeks from the first check on', () => {
    const inWeeks = Array.from({ length: 12 }, (_, week) => turnOn(day(week * 7 + 3), 1));
    const [a, b] = ['n-back', 'relational'];
    expect(inWeeks).toEqual([a, a, b, b, a, a, b, b, a, a, b, b]);
    expect([turnOn(0, 1), turnOn(day(14) - 1, 1), turnOn(day(14), 1)]).toEqual([a, a, b]);
  });

  it('is the other one for every second user', () => {
    for (const at of [0, 13, 14, 60]) {
      const inTurn = [1, 2, 3, 4].map(place => turnOn(day(at), place));
      expect(new Set(inTurn.slice(0, 2)).size).toBe(2);
      expect(inTurn.slice(2)).toEqual(inTurn.slice(0, 2));
    }
  });

  it.each([
    [-1, 1],
    [Number.NaN, 1],
    [0, 0],
    [0, 1.5]
  ])('fails loudly %d ms after the first check for place %d', (msSinceFirstCheck, place) => {
    expect(() => turnOn(msSinceFirstCheck, place)).toThrow(RangeError);
    expect(lines().at(-1)).toMatchObject({ level: 50, place, msg: 'Exercise could not be chosen' });
  });
});
