import type { Logger } from 'pino';
import { POINTS_PER_LEVEL, type ScoredCheck, trendOf } from '../checks/score.js';
import { dayOf } from '../habits/weeks.js';
import type { OutsideResult } from './results.js';

export interface TestedUser {
  /** Only of tests that share one scale. */
  results: readonly OutsideResult[];
  /** All their finished checks in order. */
  checks: readonly (ScoredCheck & { finishedAt: Date })[];
}

/** What so many people show together, or null while there are fewer than PEOPLE_NEEDED. */
export interface Shown<Finding> {
  people: number;
  finding: Finding | null;
}

/** The straight line from the level in the first check to the outside score: `base` plus `perPoint` for each point of level. */
export interface LevelMatch {
  base: number;
  perPoint: number;
  correlation: number;
  /** 95 of 100 people have an outside score within this distance of the line. */
  within: number;
}

/** The average gains of people who took the same outside test twice, near their first check and near a check from week 12 on. */
export interface GainMatch {
  appPoints: number;
  outside: { points: number; low: number; high: number };
}

export interface Match {
  level: Shown<LevelMatch>;
  gain: Shown<GainMatch>;
}

/** With 100 people a correlation of 0.7 is known to about 0.1. */
export const PEOPLE_NEEDED = 100;
/** With this many standard errors to each side, a range holds the true value 95 times out of 100. */
const ERRORS = 1.96;
const DAY = 24 * 60 * 60 * 1000;
/** A test counts when it was taken this close to a check, because the level changes over time. */
const DAYS_APART = 28;
/** The later test counts with a check from this week on. */
const LATER = 12;

const sumOf = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0);
const meanOf = (values: readonly number[]) => sumOf(values) / values.length;

const daysBetween = ({ takenOn }: OutsideResult, { finishedAt }: { finishedAt: Date }) => Math.abs(Date.parse(takenOn) - Date.parse(dayOf(finishedAt))) / DAY;

interface Pair<Check> {
  result: OutsideResult;
  check: Check;
  days: number;
}

/** The result and the check that lie closest together, or null when none are close enough. */
function closest<Check extends { finishedAt: Date }>(results: readonly OutsideResult[], checks: readonly Check[]): Pair<Check> | null {
  const pairs = results.flatMap(result => checks.map(check => ({ result, check, days: daysBetween(result, check) })));
  return pairs.filter(({ days }) => days <= DAYS_APART).toSorted((a, b) => a.days - b.days)[0] ?? null;
}

/** The two results of one test that show a gain, or null when no test was taken twice at the right times. Of several tests, the one closest to the first check counts. */
function takenTwice({ results, checks }: TestedUser): { start: Pair<TestedUser['checks'][number]>; end: Pair<TestedUser['checks'][number]> } | null {
  const pairs = [...Map.groupBy(results, ({ test }) => test).values()].flatMap(same => {
    const start = closest(same, checks.slice(0, 1));
    const end = start && closest(same.filter(({ takenOn }) => takenOn > start.result.takenOn), checks.filter(({ week }) => week >= LATER));
    return end ? [{ start, end }] : [];
  });
  return pairs.toSorted((a, b) => a.start.days - b.start.days)[0] ?? null;
}

function levelMatch(people: readonly { level: number; score: number }[]): LevelMatch {
  const [level, score] = [meanOf(people.map(own => own.level)), meanOf(people.map(own => own.score))];
  if ([people.map(own => own.level), people.map(own => own.score)].some(values => new Set(values).size === 1)) throw new RangeError('People who all have the same level or the same outside score can’t show how the two go together');
  const ofLevel = sumOf(people.map(own => (own.level - level) ** 2));
  const ofScore = sumOf(people.map(own => (own.score - score) ** 2));
  const both = sumOf(people.map(own => (own.level - level) * (own.score - score)));
  const perPoint = both / ofLevel;
  return {
    base: score - perPoint * level,
    perPoint,
    correlation: both / Math.sqrt(ofLevel * ofScore),
    within: ERRORS * Math.sqrt((ofScore - perPoint * both) / (people.length - 2))
  };
}

function gainMatch(people: readonly { appPoints: number; outside: number }[]): GainMatch {
  const gains = people.map(({ outside }) => outside);
  const points = meanOf(gains);
  const reach = ERRORS * Math.sqrt(sumOf(gains.map(gain => (gain - points) ** 2)) / (gains.length - 1) / gains.length);
  return { appPoints: meanOf(people.map(own => own.appPoints)), outside: { points, low: points - reach, high: points + reach } };
}

const shown = <Person, Finding>(people: readonly Person[], find: (people: readonly Person[]) => Finding): Shown<Finding> => ({ people: people.length, finding: people.length < PEOPLE_NEEDED ? null : find(people) });

/** How the scores of the app go together with those of outside tests: for the level at the start, and for the gain since then. */
export function matchOutsideTests(logger: Logger, users: readonly TestedUser[]): Match {
  const levels = users.flatMap(({ results, checks }) => {
    const start = closest(results, checks.slice(0, 1));
    return start ? [{ level: trendOf([start.check]).ability * POINTS_PER_LEVEL, score: start.result.score }] : [];
  });
  const gains = users.flatMap(user => {
    const twice = takenTwice(user);
    if (!twice) return [];
    const until = user.checks.filter(({ week }) => week <= twice.end.check.week);
    return [{ appPoints: trendOf(until).gain!.points, outside: twice.end.result.score - twice.start.result.score }];
  });
  const match = { level: shown(levels, levelMatch), gain: shown(gains, gainMatch) };
  logger.debug({ users: users.length, match }, 'Outside tests matched');
  return match;
}
