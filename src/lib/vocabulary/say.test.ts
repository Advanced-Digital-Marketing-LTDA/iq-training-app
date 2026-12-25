import { describe, expect, it } from 'vitest';
import { sayGap, sayWait } from './say.js';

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
    [24 * HOUR + 1, '2 days'],
    [75 * 24 * HOUR, '75 days']
  ])('of %i ms is said in full units, never shorter than it is: %s', (ms, said) => {
    expect(sayWait(ms)).toBe(said);
  });

  it('is said from the answer on', () => {
    expect([0, 1, 7].map(sayGap)).toEqual(['5 minutes', '1 day', '7 days']);
  });
});
