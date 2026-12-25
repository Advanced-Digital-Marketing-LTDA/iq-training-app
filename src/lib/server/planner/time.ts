import { type CheckAnswer, type Points, trendOf } from '../checks/score.js';
import { AREA_NAMES, type AreaName } from '../questions/areas.js';

export interface AreaCheck {
  week: number;
  answers: readonly (CheckAnswer & { area: AreaName })[];
}

export type AreaMinutes = Record<AreaName, number>;

/** A look at which area gains most. */
export interface Review {
  /** The week of the check that it was made with. */
  week: number;
  /** Where time moved to. Null when no area gained clearly more than the others, and then no time moved. */
  to: AreaName | null;
  /** The minutes a day that moved. */
  minutes: number;
}

export interface TimePlan {
  minutes: AreaMinutes;
  reviews: Review[];
}

/** The minutes a day of practice that the four areas share: rule coaching and mixed problems. */
export const PRACTICE_MINUTES = 30;
export const MINUTE = 60_000;
/** A question that took longer was left open, so the rest of its time does not count as practice. */
export const MOST_COUNTED = 5 * MINUTE;
const LEAST = PRACTICE_MINUTES / 10;
/** What an area gives when time moves. The other three give 4.5 minutes together, which keeps to half minutes and below 5. */
const GIVEN = 1.5;

const REVIEW_WEEKS = [4, 8];
/** How many checks each side of the comparison has that tells whether a user stands still. */
const HALF = 6;
/** A smaller drop than this many points says nothing. Of simulated users who gain 10 points in 12 weeks, fewer than 6 of 100 drop more, wherever they start. */
const CHANCE_DROP = 2;

const meanOf = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function moveTime(minutes: AreaMinutes, to: AreaName): AreaMinutes {
  const moved = { ...minutes };
  for (const area of AREA_NAMES) {
    if (area === to) continue;
    const given = Math.min(GIVEN, minutes[area] - LEAST);
    moved[area] -= given;
    moved[to] += given;
  }
  return moved;
}

/** The area that gained more than the other three did on average, by more than the error of that difference. Null when none did, or when it did not gain at all. */
export function gainingMost(checks: readonly AreaCheck[]): AreaName | null {
  const gains = AREA_NAMES.map(area => ({ area, ...trendOf(checks.map(({ week, answers }) => ({ week, answers: answers.filter(answer => answer.area === area) }))).gain! }));
  const best = gains.reduce((most, gain) => (gain.points > most.points ? gain : most), gains[0]!);
  const others = gains.filter(gain => gain !== best);
  const lead = best.points - meanOf(others.map(({ points }) => points));
  const error = Math.hypot(best.points - best.low, ...others.map(({ points, high }) => (high - points) / others.length));
  return best.points > 0 && lead > error ? best.area : null;
}

/**
 * How the practice time is shared out, worked out from the finished checks in order. It is looked at again with the first check from week 4 on
 * and the first from week 8 on, each time with the checks up to that one, so a later check never changes what was decided.
 */
export function planTime(checks: readonly AreaCheck[]): TimePlan {
  const due = new Set(REVIEW_WEEKS.map(week => checks.findIndex(check => check.week >= week)).filter(index => index >= 0));
  let minutes = Object.fromEntries(AREA_NAMES.map(area => [area, PRACTICE_MINUTES / AREA_NAMES.length])) as AreaMinutes;
  const reviews = [...due].map((index): Review => {
    const { week } = checks[index]!;
    const to = gainingMost(checks.slice(0, index + 1));
    if (!to) return { week, to, minutes: 0 };
    const before = minutes[to];
    minutes = moveTime(minutes, to);
    return { week, to, minutes: minutes[to] - before };
  });
  return { minutes, reviews };
}

/** The points that several checks agree on. One with a narrow range counts for more, as the square of how narrow it is. */
function levelOf(checks: readonly Points[]): number {
  const weights = checks.map(({ low, high }) => 1 / (high - low) ** 2);
  return checks.reduce((sum, { points }, i) => sum + points * weights[i]!, 0) / weights.reduce((sum, weight) => sum + weight, 0);
}

/** Whether the last six checks came out lower than the six before them, by more than chance explains in a user who gains. */
export function isFlat(checks: readonly AreaCheck[]): boolean {
  if (checks.length < 2 * HALF) return false;
  const each = trendOf(checks).checks;
  return levelOf(each.slice(-HALF)) - levelOf(each.slice(-2 * HALF, -HALF)) <= -CHANCE_DROP;
}
