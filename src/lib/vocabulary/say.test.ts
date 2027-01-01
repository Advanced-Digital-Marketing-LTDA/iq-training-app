import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { gapMs } from '#lib/server/vocabulary/schedule.js';
import { sayWait } from './say.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const SIZES = { day: 24 * HOUR, hour: HOUR, minute: MINUTE };

/** The time that the words stand for, after checking that each unit is said once, in full and with the right number of it. */
function read(said: string): number {
  const parts = said.split(/(?<=minutes?|hours?|days?) /).map(part => /^([1-9]\d*) (day|hour|minute)(s?)$/.exec(part)!);
  for (const [, count, , plural] of parts) expect(plural).toBe(count === '1' ? '' : 's');
  const units = parts.map(([, , unit]) => unit);
  expect(['day', 'hour', 'day hour', 'minute']).toContain(units.join(' '));
  for (const [, count, unit] of parts) if (unit !== 'day') expect(Number(count)).toBeLessThan(unit === 'hour' ? 24 : 60);
  return parts.reduce((sum, [, count, unit]) => sum + Number(count) * SIZES[unit as keyof typeof SIZES], 0);
}

describe('the wait for a word', () => {
  it('is said in full minutes up to an hour and in full hours from then on, never shorter than it is', async () => {
    const gaps = fc.integer({ min: 0, max: 6 }).map(gapMs);
    const around = fc.tuple(fc.integer({ min: 1, max: 2000 }), fc.constantFrom(MINUTE, HOUR, 24 * HOUR), fc.integer({ min: -1, max: 1 })).map(([count, unit, off]) => count * unit + off);
    const anyWait = fc.oneof(fc.integer({ min: 1, max: 2 * HOUR }), fc.integer({ min: 1, max: 100 * 24 * HOUR }), around, gaps);
    await fc.assert(
      fc.property(anyWait, ms => {
        const said = read(sayWait(ms));
        expect(said).toBeGreaterThanOrEqual(ms);
        expect(said - ms).toBeLessThan(ms <= 59 * MINUTE ? MINUTE : HOUR);
      }),
      { numRuns: 1000 }
    );
  });
});
