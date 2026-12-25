import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { finishedChecks } from '../checks/checks.js';
import { inRound, LESSON_QUESTIONS, type LessonStates, lessonStates, nextLesson } from '../lessons/progress.js';
import type { LessonName } from '../lessons/lessons.js';
import { lockUser } from '../db/answers.js';
import type { Database, Transaction } from '../db/client.js';
import { nBackRounds, practiceQuestions, relationalQuestions, trainingSessions } from '../db/schema.js';
import type { Exercise } from '../experimental/rotation.js';
import { takeTurn } from '../experimental/turns.js';
import { areaOf } from '../questions/areas.js';
import { PRACTICE_TYPES, practiceQuestion } from '../questions/index.js';
import { storedType } from '../questions/stored-type.js';
import { refuse } from '../refusal.js';
import { wordsSince } from '../vocabulary/reviews.js';
import { type AreaCheck, isFlat, MINUTE, MOST_COUNTED, planTime, PRACTICE_MINUTES, type PracticeAnswer, reviewChecks, type TimePlan } from './time.js';

const MIXED = { name: 'mixed', minutes: PRACTICE_MINUTES / 2 } as const;
const VOCABULARY = { name: 'vocabulary', minutes: 5 } as const;
const EXPERIMENTAL = { name: 'experimental', minutes: 10 } as const;
/** The parts of a session in order. */
const PARTS = [
  { name: 'coaching', minutes: PRACTICE_MINUTES / 2 },
  MIXED,
  VOCABULARY,
  EXPERIMENTAL
] as const;

export type PartName = (typeof PARTS)[number]['name'];

/** The next session can start this long after the last one did. One that starts in the morning lasts for the day, and one in the evening is over by noon. */
const HOURS_APART = 16;

/** How much of a part is done, in whole minutes or in questions, up to the total. */
export interface Progress {
  done: number;
  total: number;
  unit: 'minutes' | 'questions';
}

export interface Part extends Progress {
  name: PartName;
  /** The time it is planned to take. */
  minutes: number;
}

export interface Today {
  /** Whether the first check is finished, which has to come before any training. */
  isReady: boolean;
  /** Whether a session is going on or done. When not, one can start. */
  hasSession: boolean;
  isDone: boolean;
  /** Without the experimental one in a session from before it was in the app. */
  parts: Part[];
  /** The experimental exercise of today's session, once it has started. */
  exercise: Exercise | null;
  /** The lesson to coach next, or the one under way. */
  lesson: LessonName;
  plan: TimePlan;
  /** Whether the last six checks came out lower than the six before them. */
  isFlat: boolean;
}

/** The time that a group of answers took, as far as it counts, for the ones given after `since` or for all of them. */
const countedMs = ({ timeTakenMs, answeredAt }: typeof practiceQuestions | typeof nBackRounds | typeof relationalQuestions, since: Date | null) =>
  sql<number>`coalesce(sum(least(${timeTakenMs}, ${MOST_COUNTED})) filter (where ${answeredAt} > ${since?.toISOString() ?? '-infinity'}::timestamptz), 0)::float8`;

export const practicedMs = (since: Date | null) => countedMs(practiceQuestions, since);

/** The answers to the mixed problems up to a time, which show the gains of each area together with the checks. Lessons teach the rule they then ask for, so they would show more than was gained. */
export async function mixedAnswers(db: Database | Transaction, logger: Logger, userId: string, until: Date): Promise<PracticeAnswer[]> {
  const { id, type, level, seed, optionCount, isRight, answeredAt } = practiceQuestions;
  const rows = await db
    .select({ id, type, level, seed, optionCount, isRight, answeredAt })
    .from(practiceQuestions)
    .where(and(eq(practiceQuestions.userId, userId), isNull(practiceQuestions.lesson), lt(answeredAt, new Date(until.getTime() + 1))));
  logger.debug({ userId, until, answers: rows.length, optionsRecounted: rows.filter(({ optionCount }) => optionCount === null).length }, 'Mixed problems looked up');
  return rows.map(row => {
    const known = storedType(logger, 'Practice', PRACTICE_TYPES, userId, row);
    // A question is fully determined by its type, level and seed, so drawing it again gives the exact count.
    const options = row.optionCount ?? practiceQuestion(logger, known, row.level, row.seed).options.length;
    return { area: areaOf(known), type: known, level: row.level, options, isRight: row.isRight!, answeredAt: row.answeredAt! };
  });
}

/** The plan that follows from the finished checks. Practice after the last look at it can't change it any more, so it is not read. */
async function planFrom(db: Database | Transaction, logger: Logger, userId: string, checks: readonly AreaCheck[]): Promise<TimePlan> {
  const last = reviewChecks(checks).at(-1);
  return planTime(checks, last ? await mixedAnswers(db, logger, userId, last.finishedAt) : []);
}

/** How the practice time is shared out now, the looks at it so far, and since when. Practice from before that was for another plan. */
export async function currentPlan(db: Database | Transaction, logger: Logger, userId: string): Promise<TimePlan & { since: Date | null }> {
  const checks = await finishedChecks(db, logger, userId);
  const { minutes, reviews } = await planFrom(db, logger, userId, checks);
  const last = reviews.findLast(({ to }) => to !== null);
  const since = last ? checks.find(({ week }) => week === last.week)!.finishedAt : null;
  logger.debug({ userId, minutes, since }, 'Practice time planned');
  return { minutes, reviews, since };
}

type Session = typeof trainingSessions.$inferSelect;

/** The session of today, or null when there is none yet. */
async function currentSession(db: Database | Transaction, userId: string): Promise<Session | null> {
  const [session] = await db
    .select()
    .from(trainingSessions)
    .where(and(eq(trainingSessions.userId, userId), gt(trainingSessions.startedAt, sql`now() - make_interval(hours => ${HOURS_APART})`)))
    .orderBy(desc(trainingSessions.startedAt))
    .limit(1);
  return session ?? null;
}

type Count = (db: Database, logger: Logger, userId: string, session: Session) => Promise<Progress | null>;

/** How much of a part of today's session is done, or null without a session. */
async function progressNow(db: Database, logger: Logger, userId: string, count: Count): Promise<Progress | null> {
  const session = await currentSession(db, userId);
  if (session) return count(db, logger, userId, session);
  logger.debug({ userId }, 'No session is going on');
  return null;
}

export const mixedProgress = (db: Database, logger: Logger, userId: string) => progressNow(db, logger, userId, mixedSince);
export const vocabularyProgress = (db: Database, logger: Logger, userId: string) => progressNow(db, logger, userId, vocabularySince);
export const experimentalProgress = (db: Database, logger: Logger, userId: string) => progressNow(db, logger, userId, experimentalSince);

/** The experimental exercise of today's session, or null when none is going on. */
export async function currentExercise(db: Database, logger: Logger, userId: string): Promise<Exercise | null> {
  const exercise = (await currentSession(db, userId))?.exercise ?? null;
  logger.debug({ userId, exercise }, 'Exercise of the session looked up');
  return exercise;
}

const inMinutes = (ms: number, total: number): Progress => ({ done: Math.min(total, Math.floor(ms / MINUTE)), total, unit: 'minutes' });

async function mixedSince(db: Database, logger: Logger, userId: string, { startedAt: start }: Session): Promise<Progress> {
  const [row] = await db.select({ ms: practicedMs(start) }).from(practiceQuestions).where(and(eq(practiceQuestions.userId, userId), isNull(practiceQuestions.lesson)));
  logger.debug({ userId, start, ms: row!.ms }, 'Mixed problems counted');
  return inMinutes(row!.ms, MIXED.minutes);
}

/** The part is over early when no word is left for this session. */
async function vocabularySince(db: Database, logger: Logger, userId: string, { startedAt: start }: Session): Promise<Progress> {
  const { ms, isAnyLeft } = await wordsSince(db, logger, userId, start);
  const progress = inMinutes(ms, VOCABULARY.minutes);
  return isAnyLeft ? progress : { ...progress, done: progress.total };
}

/** Only the exercise of the session counts. */
async function experimentalSince(db: Database, logger: Logger, userId: string, { startedAt: start, exercise }: Session): Promise<Progress | null> {
  if (!exercise) {
    logger.debug({ userId, start }, 'Session has no experimental exercise');
    return null;
  }
  const table = exercise === 'n-back' ? nBackRounds : relationalQuestions;
  const [row] = await db.select({ ms: countedMs(table, start) }).from(table).where(eq(table.userId, userId));
  logger.debug({ userId, start, exercise, ms: row!.ms }, 'Experimental exercise counted');
  return inMinutes(row!.ms, EXPERIMENTAL.minutes);
}

/** One lesson finished in today's session is the whole part. Until then, it is as far as the lesson that is up. */
function coachingProgress(states: LessonStates, lesson: LessonName, start: Date | null): Progress {
  const isDone = start !== null && Object.values(states).some(({ finishedAt }) => finishedAt.some(at => at > start));
  return { done: isDone ? LESSON_QUESTIONS : inRound(states[lesson].answered), total: LESSON_QUESTIONS, unit: 'questions' };
}

/** Today's session with what is done of it, and the plan behind it. */
export async function todayOf(db: Database, logger: Logger, userId: string): Promise<Today> {
  const checks = await finishedChecks(db, logger, userId);
  const plan = await planFrom(db, logger, userId, checks);
  const session = await currentSession(db, userId);
  const states = await lessonStates(db, logger, userId);
  const lesson = nextLesson(states, plan.minutes);
  const progress: Partial<Record<PartName, Progress | null>> = { coaching: coachingProgress(states, lesson, session?.startedAt ?? null) };
  if (session) {
    progress.mixed = await mixedSince(db, logger, userId, session);
    progress.vocabulary = await vocabularySince(db, logger, userId, session);
    progress.experimental = await experimentalSince(db, logger, userId, session);
  }
  const parts = PARTS.filter(({ name }) => progress[name] !== null).map((part): Part => ({ ...part, ...(progress[part.name] ?? { done: 0, total: part.minutes, unit: 'minutes' }) }));
  const today = {
    isReady: checks.length > 0,
    hasSession: session !== null,
    isDone: parts.every(({ done, total }) => done === total),
    parts,
    exercise: session?.exercise ?? null,
    lesson,
    plan,
    isFlat: isFlat(checks)
  };
  logger.debug({ userId, ...today }, 'Today looked up');
  return today;
}

/** Starts today's session, or goes on with it. */
export function startSession(db: Database, logger: Logger, userId: string): Promise<void> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    if ((await finishedChecks(tx, logger, userId)).length === 0) refuse(logger, 'Session', 'no-first-check', { userId });
    if (await currentSession(tx, userId)) {
      logger.debug({ userId }, 'Session is going on already');
      return;
    }
    const [session] = await tx.insert(trainingSessions).values({ userId, exercise: await takeTurn(tx, logger, userId) }).returning();
    logger.debug({ userId, sessionId: session!.id, exercise: session!.exercise }, 'Session started');
  });
}
