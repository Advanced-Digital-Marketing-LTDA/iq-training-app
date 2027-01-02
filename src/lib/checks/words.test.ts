import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isRising, minutesFor, sayOpening, sayRange, sayTrend, signed } from './words.js';

const anyRanged = fc.tuple(fc.integer({ min: -170, max: 170 }), fc.nat(100), fc.nat(100)).map(([points, below, above]) => ({ points, low: points - below, high: points + above }));
/** Also the ranges that end right at 0. */
const anyPoints = fc.oneof(anyRanged, fc.nat(100).map(high => ({ points: high, low: 0, high })), fc.integer({ min: 1, max: 100 }).map(low => ({ points: -low, low: -low, high: 0 })));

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

  it('call a trend up or down only when the whole range is on that side of 0', async () => {
    await fc.assert(
      fc.property(anyPoints, trend => {
        expect(/\bup$/.test(sayTrend(trend))).toBe(trend.low > 0);
        expect(/\bdown$/.test(sayTrend(trend))).toBe(trend.high < 0);
        expect(isRising(trend)).toBe(trend.low > 0);
      })
    );
  });

  it('give every question the same 45 seconds', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 1000 }), questions => {
        expect(minutesFor(questions) * 60).toBeCloseTo(questions * 45);
      })
    );
  });

  it('say in how many days the next check opens, with one day as one', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.constant(1), fc.nat(10_000)), days => {
        const [, said, unit] = /(\d+) (days?)\.$/.exec(sayOpening(days))!;
        expect([Number(said), unit]).toEqual([days, days === 1 ? 'day' : 'days']);
      })
    );
  });
});
