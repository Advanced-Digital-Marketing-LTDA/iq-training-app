import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { minutesFor, sayOpening, sayRange, sayTrend, signed } from './words.js';

const anyPoints = fc.tuple(fc.integer({ min: -170, max: 170 }), fc.nat(100), fc.nat(100)).map(([points, below, above]) => ({ points, low: points - below, high: points + above }));

describe('points in words', () => {
  it('can be read back with their sign', async () => {
    await fc.assert(
      fc.property(anyPoints, ({ points, low, high }) => {
        const read = (said: string) => Number(said.replace('−', '-'));
        expect(read(signed(points))).toBe(points);
        expect(/^[+−]/.test(signed(points))).toBe(points !== 0);
        expect(sayRange({ points, low, high }).split(' to ').map(read)).toEqual([low, high]);
      })
    );
  });

  it('call a trend clear only when the whole range is on one side of 0', async () => {
    await fc.assert(
      fc.property(anyPoints, trend => {
        const isClear = trend.low * trend.high > 0;
        expect(sayTrend(trend)).toBe(isClear ? `Your score is going ${trend.points > 0 ? 'up' : 'down'}` : 'No clear change yet');
      })
    );
  });

  it('do not call a trend clear that may just as well be none', () => {
    expect(sayTrend({ points: 5, low: 0, high: 9 })).toBe('No clear change yet');
    expect(sayTrend({ points: -5, low: -9, high: 0 })).toBe('No clear change yet');
  });

  it('give 45 seconds for each question', () => {
    expect([20, 60, 100].map(minutesFor)).toEqual([15, 45, 75]);
  });

  it('count one day as a day', () => {
    expect([1, 2].map(sayOpening)).toEqual(['Your next check opens in 1 day.', 'Your next check opens in 2 days.']);
  });
});
