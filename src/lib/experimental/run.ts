/** The pause between the start and the first trial. */
export const LEAD_MS = 1500;
/** How long a trial takes, and how much of it its square is there. */
export const TRIAL_MS = 2500;
export const SHOWN_MS = 500;

export interface Moment {
  /** Before the first trial, -1. */
  trial: number;
  isShown: boolean;
}

/** What is on the screen of a round so long after its start, or null once it is over. */
export function momentAt(ms: number, count: number): Moment | null {
  if (ms < LEAD_MS) return { trial: -1, isShown: false };
  const trial = Math.floor((ms - LEAD_MS) / TRIAL_MS);
  return trial < count ? { trial, isShown: (ms - LEAD_MS) % TRIAL_MS < SHOWN_MS } : null;
}

/** Whether a square never made it to the screen by this moment, when `seen` was the last trial that did. */
export function isSkipped(seen: number, moment: Moment | null, count: number): boolean {
  if (!moment) return count - 1 > seen;
  return (moment.isShown ? moment.trial - 1 : moment.trial) > seen;
}
