import type { Logger } from 'pino';
import { type CheckAnswer, type Points, POINTS_PER_LEVEL, type ScoredCheck, trendOf } from '../checks/score.js';
import { sumOf } from '../sums.js';
import { type Exercise, EXERCISES, exerciseOn } from './rotation.js';

/** A user who has come to the first check that the program can end with. */
export interface Finisher {
  /** Which exercise they began with follows from their place in the order. */
  place: number;
  /** When they started their first check, from which the turns of the exercises count. */
  startedAt: Date;
  /** All their checks up to that one. */
  checks: readonly (ScoredCheck & { finishedAt: Date })[];
}

/** The answer after a set number of users. */
export interface Look {
  users: number;
  /** How many points more n-back adds in its six weeks of the program than relational reasoning in its own six. Below 0, relational reasoning adds more. */
  lead: Points;
  /** Null when the range does not tell. */
  better: Exercise | null;
}

export interface Comparison {
  finishers: number;
  looks: Look[];
  /** How many users the next look needs. Null after the last one. */
  nextLook: number | null;
}

/** The comparison is made with the first 300 users, which shows a strong effect, and with the first 1,000 for a small one. Looking more often would find differences that are only chance. */
export const LOOKS = [300, 1000] as const;
/** With this many standard errors to each side, both ranges together hold the true value 95 times out of 100. */
const ERRORS = 2.2414;

const WEEK = 7 * 24 * 60 * 60 * 1000;
const WEEKS_EACH = 6;

/** The weeks with n-back minus those with relational reasoning, up to a time in weeks since the first check began. Part of a week counts as such, since a check can be taken days after it opens. */
function leadInWeeks(logger: Logger, place: number, time: number): number {
  const parts = Array.from({ length: Math.ceil(time) }, (_, past) => Math.min(1, time - past));
  return sumOf(parts.map((part, past) => (exerciseOn(logger, past * WEEK, place) === 'n-back' ? part : -part)));
}

/** What the answers of a check say about how far the user stood above or below their line. */
interface Deviation {
  /** How much likelier the answers get for each level above the line. */
  pull: number;
  /** How much the answers can tell. `pull` divided by it is the best guess of the distance, in levels. */
  information: number;
}

function deviationFrom(ability: number, answers: readonly CheckAnswer[]): Deviation {
  const each = answers.map(({ level, options, isRight }) => {
    const isKnown = 1 / (1 + Math.exp(level - ability));
    const chance = isKnown + (1 - isKnown) / options;
    const slope = isKnown * (1 - isKnown) * (1 - 1 / options);
    const share = slope / (chance * (1 - chance));
    return { pull: (Number(isRight) - chance) * share, information: slope * share };
  });
  return { pull: sumOf(each.map(({ pull }) => pull)), information: sumOf(each.map(({ information }) => information)) };
}

/** What is left of the values once the straight line over the times that fits them best is taken out. */
function besidesLine(times: readonly number[], values: readonly number[], weights: readonly number[]): number[] {
  const meanOf = (of: readonly number[]) => sumOf(of.map((value, i) => value * weights[i]!)) / sumOf(weights);
  const [middle, mean] = [meanOf(times), meanOf(values)];
  const slope = meanOf(times.map((time, i) => (time - middle) * (values[i]! - mean))) / meanOf(times.map(time => (time - middle) ** 2));
  return values.map((value, i) => value - mean - slope * (times[i]! - middle));
}

/** What one user says about the difference: `sum` divided by `weight` is their own estimate, which counts for more the more their checks can tell. */
interface Evidence {
  sum: number;
  weight: number;
}

/** Compares the user only with their own steady gain, so it does not matter how able they are or how fast they gain. */
function evidenceOf(logger: Logger, { place, startedAt, checks }: Finisher): Evidence {
  const { ability, gain } = trendOf(checks);
  const last = checks.at(-1)!.week;
  // How hard the sealed types are is not known for sure, and the others are enough.
  const deviations = checks.map(({ week, answers }) => deviationFrom(ability - (gain!.points / POINTS_PER_LEVEL) * (1 - week / last), answers.filter(({ isSealed }) => !isSealed)));
  const times = checks.map(({ finishedAt }) => (finishedAt.getTime() - startedAt.getTime()) / WEEK);
  const leads = besidesLine(times, times.map(time => leadInWeeks(logger, place, time)), deviations.map(({ information }) => information));
  return { sum: sumOf(leads.map((lead, i) => lead * deviations[i]!.pull)), weight: sumOf(leads.map((lead, i) => lead ** 2 * deviations[i]!.information)) };
}

/** The estimate that the users of a group agree on, and the variance of it that follows from how much they differ. */
function agreed(first: Exercise, group: readonly Evidence[]): { mean: number; variance: number } {
  const weight = sumOf(group.map(user => user.weight));
  if (group.length < 2 || weight === 0) throw new RangeError(`The checks of ${group.length} users who began with ${first} can't tell the exercises apart`);
  const mean = sumOf(group.map(({ sum }) => sum)) / weight;
  const spread = sumOf(group.map(user => (user.sum - mean * user.weight) ** 2));
  return { mean, variance: (spread * group.length) / (group.length - 1) / weight ** 2 };
}

/** The exercise that the whole range speaks for, if any. */
function betterOf({ low, high }: Points): Exercise | null {
  if (low > 0) return 'n-back';
  return high < 0 ? 'relational' : null;
}

function lookAt(users: readonly (Evidence & { first: Exercise })[]): Look {
  // Scores can rise faster early on for everyone. That favors one exercise for those who began with it and the other one for the rest, so with both halves counting the same it cancels out.
  const halves = EXERCISES.map(first => agreed(first, users.filter(user => user.first === first)));
  // A week of n-back in place of one of relational reasoning changes the lead by two.
  const scale = 2 * WEEKS_EACH * POINTS_PER_LEVEL;
  const points = (scale * sumOf(halves.map(({ mean }) => mean))) / 2;
  const reach = (ERRORS * scale * Math.sqrt(sumOf(halves.map(({ variance }) => variance)))) / 2;
  const lead = { points, low: points - reach, high: points + reach };
  return { users: users.length, lead, better: betterOf(lead) };
}

/** Which exercise adds more to the score, judged on all users together. For one user the checks are too rough to tell. */
export function compareExercises(logger: Logger, finishers: readonly Finisher[]): Comparison {
  const reached = LOOKS.filter(users => users <= finishers.length);
  const inOrder = finishers.toSorted((a, b) => a.checks.at(-1)!.finishedAt.getTime() - b.checks.at(-1)!.finishedAt.getTime()).slice(0, reached.at(-1) ?? 0);
  const evidence = inOrder.map(finisher => ({ ...evidenceOf(logger, finisher), first: exerciseOn(logger, 0, finisher.place) }));
  const comparison = { finishers: finishers.length, looks: reached.map(users => lookAt(evidence.slice(0, users))), nextLook: LOOKS.find(users => users > finishers.length) ?? null };
  logger.debug(comparison, 'Exercises compared');
  return comparison;
}
