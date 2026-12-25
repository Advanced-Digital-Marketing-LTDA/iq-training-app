import { type CheckAnswer, type Points, trendOf } from '../checks/score.js';
import { AREA_NAMES, type AreaName } from '../questions/areas.js';
import type { PracticeType } from '../questions/index.js';

export interface AreaCheck {
  week: number;
  finishedAt: Date;
  answers: readonly (CheckAnswer & { area: AreaName })[];
}

/** An answer to one of the mixed problems. */
export interface PracticeAnswer extends Omit<CheckAnswer, 'isSealed'> {
  area: AreaName;
  type: PracticeType;
  answeredAt: Date;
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

const WEEK = 7 * 24 * 60 * 60 * 1000;
const REVIEW_WEEKS = [4, 8];
/** How many checks each side of the comparison has that tells whether a user stands still. */
const HALF = 6;
/** A smaller drop than this many points says nothing. Of simulated users who gain 10 points in 12 weeks, fewer than 6 of 100 drop more, wherever they start. */
const CHANCE_DROP = 2;

const sumOf = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
const meanOf = (values: readonly number[]) => sumOf(values) / values.length;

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

/** The points an area gained, and how far off they can be. */
interface Gain {
  area: AreaName;
  points: number;
  error: number;
}

const gainOf = (area: AreaName, { points, low, high }: Points): Gain => ({ area, points, error: (high - low) / 2 });

/**
 * What the practice of one type gained in this many weeks, as if it went on at the same pace all the time.
 * Null when it covers less than half of them, because a pace seen for a short time says too little about the rest.
 */
function typeGain(area: AreaName, answers: readonly PracticeAnswer[], weeks: number): Gain | null {
  const inOrder = answers.toSorted((a, b) => a.answeredAt.getTime() - b.answeredAt.getTime());
  const weekOf = ({ answeredAt }: PracticeAnswer) => (answeredAt.getTime() - inOrder[0]!.answeredAt.getTime()) / WEEK;
  const practiced = [...Map.groupBy(inOrder, answer => Math.floor(weekOf(answer))).values()].map(ofWeek => ({
    week: meanOf(ofWeek.map(weekOf)),
    answers: ofWeek.map(answer => ({ ...answer, isSealed: false }))
  }));
  const start = practiced[0]!.week;
  const covered = practiced.at(-1)!.week - start;
  if (covered < weeks / 2) return null;
  const { points, error } = gainOf(area, trendOf(practiced.map(({ week, answers: ofWeek }) => ({ week: week - start, answers: ofWeek }))).gain!);
  return { area, points: (points * weeks) / covered, error: (error * weeks) / covered };
}

/**
 * What an area gained by each of its types of practice. Types differ in how hard they are at the same level and can start at any time,
 * so each is compared only with itself, and one that covers too little time says nothing.
 */
function practiceGains(area: AreaName, answers: readonly PracticeAnswer[], weeks: number): Gain[] {
  const byType = Map.groupBy(answers.filter(answer => answer.area === area), ({ type }) => type);
  return [...byType.values()].map(ofType => typeGain(area, ofType, weeks)).filter(gain => gain !== null);
}

/** Several measures of the same gain as one, in which the surer ones count for more. */
function together(area: AreaName, gains: readonly Gain[]): Gain {
  const weights = gains.map(({ error }) => error ** -2);
  const weight = sumOf(weights);
  return { area, points: sumOf(gains.map(({ points }, i) => points * weights[i]!)) / weight, error: weight ** -0.5 };
}

/**
 * The area that gained more than the other three did on average, by more than the error of that difference, counting checks and practice.
 * People also get better at a type of question just by repeating it, so it has to gain in the checks too, and more than each of the others.
 * Null when there is none, or when it did not gain at all.
 */
export function gainingMost(checks: readonly AreaCheck[], practice: readonly PracticeAnswer[]): AreaName | null {
  const weeks = checks.at(-1)!.week;
  const checked = AREA_NAMES.map(area => gainOf(area, trendOf(checks.map(({ week, answers }) => ({ week, answers: answers.filter(answer => answer.area === area) }))).gain!));
  const gains = checked.map(gain => together(gain.area, [gain, ...practiceGains(gain.area, practice, weeks)]));
  const best = gains.toSorted((a, b) => b.points - a.points)[0]!;
  const others = gains.filter(gain => gain !== best);
  const lead = best.points - meanOf(others.map(({ points }) => points));
  const error = Math.hypot(best.error, ...others.map(gain => gain.error / others.length));
  const inChecks = checked.find(({ area }) => area === best.area)!.points;
  const isConfirmed = inChecks > 0 && checked.every(({ area, points }) => area === best.area || points < inChecks);
  return best.points > 0 && isConfirmed && lead > error ? best.area : null;
}

/** The checks with which the practice time is looked at again: the first from week 4 on and the first from week 8 on. */
export function reviewChecks(checks: readonly AreaCheck[]): AreaCheck[] {
  return [...new Set(REVIEW_WEEKS.map(week => checks.find(check => check.week >= week)))].filter(check => check !== undefined);
}

/**
 * How the practice time is shared out, worked out from the finished checks in order and the practice. Each time it is looked at again, only what was
 * answered up to that check counts, so later answers never change what was decided.
 */
export function planTime(checks: readonly AreaCheck[], practice: readonly PracticeAnswer[]): TimePlan {
  let minutes = Object.fromEntries(AREA_NAMES.map(area => [area, PRACTICE_MINUTES / AREA_NAMES.length])) as AreaMinutes;
  const reviews = reviewChecks(checks).map(({ week, finishedAt }): Review => {
    const to = gainingMost(checks.filter(check => check.week <= week), practice.filter(({ answeredAt }) => answeredAt <= finishedAt));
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
  return sumOf(checks.map(({ points }, i) => points * weights[i]!)) / sumOf(weights);
}

/** Whether the last six checks came out lower than the six before them, by more than chance explains in a user who gains. */
export function isFlat(checks: readonly AreaCheck[]): boolean {
  if (checks.length < 2 * HALF) return false;
  const each = trendOf(checks).checks;
  return levelOf(each.slice(-HALF)) - levelOf(each.slice(-2 * HALF, -HALF)) <= -CHANCE_DROP;
}
