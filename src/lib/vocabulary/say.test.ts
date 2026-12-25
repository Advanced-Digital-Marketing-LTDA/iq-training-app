import { describe, expect, it } from 'vitest';
import { gapMs } from '#lib/server/vocabulary/schedule.js';
import { sayWait } from './say.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('the wait for a word', () => {
  it.each([
    [1, '1 minute'],
    [MINUTE, '1 minute'],
    [MINUTE + 1, '2 minutes'],
    [HOUR, '1 hour'],
    [59 * MINUTE + 1, '1 hour'],
    [59 * MINUTE, '59 minutes'],
    [HOUR + 1, '2 hours'],
    [23 * HOUR, '23 hours'],
    [23 * HOUR + 1, '1 day'],
    [24 * HOUR + 1, '1 day 1 hour'],
    [40 * HOUR, '1 day 16 hours'],
    [48 * HOUR, '2 days'],
    [75 * 24 * HOUR, '75 days']
  ])('of %i ms is said in full units, never shorter than it is: %s', (ms, said) => {
    expect(sayWait(ms)).toBe(said);
  });

  it('is the real one for every gap between reviews', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(stage => sayWait(gapMs(stage)))).toEqual(['5 minutes', '16 hours', '2 days 16 hours', '6 days 16 hours', '15 days 16 hours', '34 days 16 hours', '74 days 16 hours']);
  });
});
