import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSkipped, LEAD_MS, momentAt, SHOWN_MS, TRIAL_MS } from './run.js';

const anyCount = fc.integer({ min: 1, max: 40 });
/** Times between the frames of a screen that keeps up: none longer than a square is there. */
const anyFrames = fc.array(fc.integer({ min: 20, max: SHOWN_MS }), { minLength: 1, maxLength: 20 });

/** Watches a round frame by frame, and says at which frames a square turned out to be skipped. Between `from` and `to` the screen shows nothing. */
function watch(count: number, frames: number[], from = 0, to = 0): boolean[] {
  const skipped: boolean[] = [];
  let seen = -1;
  for (let ms = 0, frame = 0; ; ms += frames[frame++ % frames.length]!) {
    if (ms >= from && ms < to) continue;
    const moment = momentAt(ms, count);
    const isGone = isSkipped(seen, moment, count);
    skipped.push(isGone);
    if (!isGone && moment?.isShown) seen = moment.trial;
    if (!moment) return skipped;
  }
}

describe('the moments of a round', () => {
  it('are the lead, each trial shown and then hidden, and the end', async () => {
    await fc.assert(
      fc.property(anyCount, fc.nat(45), fc.nat(TRIAL_MS - 1), fc.nat(LEAD_MS - 1), (count, trial, into, early) => {
        expect(momentAt(early, count)).toEqual({ trial: -1, isShown: false });
        expect(momentAt(LEAD_MS + trial * TRIAL_MS + into, count)).toEqual(trial < count ? { trial, isShown: into < SHOWN_MS } : null);
      }),
      { numRuns: 500 }
    );
  });

  it('skip no square on a screen that keeps up, and tell when it went past one', async () => {
    await fc.assert(
      fc.property(anyCount, anyFrames, fc.nat(39), (count, frames, pick) => {
        expect(watch(count, frames)).not.toContain(true);
        const start = LEAD_MS + (pick % count) * TRIAL_MS;
        expect(watch(count, frames, start, start + SHOWN_MS)).toContain(true);
      })
    );
  });
});
