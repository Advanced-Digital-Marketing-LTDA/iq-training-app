import { describe, expect, it } from 'vitest';
import { localDay, sayDay, sayDuration } from './words.js';

describe('the words of the log', () => {
  it.each([
    [0, '0 min'],
    [30, '30 min'],
    [59.6, '1 h'],
    [60, '1 h'],
    [450.5, '7 h 31 min'],
    [480, '8 h']
  ])('%d minutes are %s', (minutes, said) => {
    expect(sayDuration(minutes)).toBe(said);
  });

  it('name a day the same way everywhere', () => {
    expect(sayDay('2026-03-01')).toBe('Sun, Mar 1');
    expect(sayDay('2026-12-31')).toBe('Thu, Dec 31');
  });

  it('take the day from the clock of the user', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDay(new Date(2026, 10, 30, 0, 0))).toBe('2026-11-30');
  });
});
