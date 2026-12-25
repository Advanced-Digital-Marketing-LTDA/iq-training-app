import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSkipped, LEAD_MS, momentAt, SHOWN_MS, TRIAL_MS } from './run.js';

describe('the moments of a round', () => {
  it('are the lead, each trial shown and then hidden, and the end', () => {
    const at = (ms: number) => momentAt(ms, 2);
    expect(at(0)).toEqual({ trial: -1, isShown: false });
    expect(at(LEAD_MS - 1)).toEqual({ trial: -1, isShown: false });
    expect(at(LEAD_MS)).toEqual({ trial: 0, isShown: true });
    expect(at(LEAD_MS + SHOWN_MS)).toEqual({ trial: 0, isShown: false });
    expect(at(LEAD_MS + TRIAL_MS)).toEqual({ trial: 1, isShown: true });
    expect(at(LEAD_MS + 2 * TRIAL_MS - 1)).toEqual({ trial: 1, isShown: false });
    expect(at(LEAD_MS + 2 * TRIAL_MS)).toBeNull();
  });

  it('skip a square only when the screen went past one', () => {
    expect(isSkipped(-1, { trial: -1, isShown: false }, 5)).toBe(false);
    expect(isSkipped(-1, { trial: 0, isShown: true }, 5)).toBe(false);
    expect(isSkipped(0, { trial: 0, isShown: false }, 5)).toBe(false);
    expect(isSkipped(4, null, 5)).toBe(false);
    expect(isSkipped(-1, { trial: 0, isShown: false }, 5)).toBe(true);
    expect(isSkipped(0, { trial: 2, isShown: true }, 5)).toBe(true);
    expect(isSkipped(3, null, 5)).toBe(true);
  });

  it('never go back, and end after the last trial', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 40 }), fc.array(fc.nat(150_000)), (count, times) => {
        const trials = times.toSorted((a, b) => a - b).map(ms => momentAt(ms, count)?.trial ?? count);
        expect(trials).toEqual(trials.toSorted((a, b) => a - b));
        expect(Math.max(-1, ...trials)).toBeLessThanOrEqual(count);
      })
    );
  });
});
