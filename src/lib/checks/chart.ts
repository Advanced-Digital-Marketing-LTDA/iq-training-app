import type { Overview } from '#lib/server/checks/checks.js';

type Trend = NonNullable<Overview['trend']>;

export const SIZE = { width: 640, height: 300 };
const PLOT = { left: 48, right: 628, top: 12, bottom: 262 };
/** The shortest program, which always fits in. */
const LEAST_WEEKS = 12;
const STEPS = [10, 20, 50];
const MOST_LINES = 8;

/** Where everything of the trend goes in the chart. */
export function chartOf({ gain, checks }: Trend) {
  const lastWeek = checks.at(-1)!.week;
  const lowest = Math.min(0, ...checks.map(({ low }) => low));
  const highest = Math.max(0, ...checks.map(({ high }) => high));
  const step = STEPS.find(size => (highest - lowest) / size <= MOST_LINES - 2) ?? STEPS.at(-1)!;
  const bottom = Math.floor(lowest / step);
  const top = Math.ceil(highest / step);
  const weeks = Math.max(LEAST_WEEKS, lastWeek);
  // Ten labels fit on the axis, so the longer the program is, the more weeks lie between them.
  const every = 2 * Math.ceil(weeks / 18);

  const xOf = (week: number) => PLOT.left + 20 + (week / weeks) * (PLOT.right - PLOT.left - 40);
  const yOf = (points: number) => PLOT.bottom - ((points / step - bottom) / (top - bottom)) * (PLOT.bottom - PLOT.top);
  return {
    plot: PLOT,
    lines: Array.from({ length: top - bottom + 1 }, (_, i) => ({ points: (bottom + i) * step + 0, y: yOf((bottom + i) * step) })),
    weeks: Array.from({ length: Math.floor(weeks / every) + 1 }, (_, i) => ({ week: i * every, x: xOf(i * every) })),
    checks: checks.map(check => ({ ...check, x: xOf(check.week), y: yOf(check.points), from: yOf(check.low), to: yOf(check.high) })),
    trend: gain && { from: { x: xOf(0), y: yOf(0) }, to: { x: xOf(lastWeek), y: yOf(gain.points) } }
  };
}
