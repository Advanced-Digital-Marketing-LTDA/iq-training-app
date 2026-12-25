import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { finishedChecks } from '../checks/checks.js';
import { lockUser } from '../db/answers.js';
import type { Database, Transaction } from '../db/client.js';
import { practiceQuestions, trainingSessions } from '../db/schema.js';
import { refuse } from '../refusal.js';
import { type AreaMinutes, isFlat, planTime, PRACTICE_MINUTES, type TimePlan } from './time.js';

const MIXED = { name: 'mixed', minutes: PRACTICE_MINUTES / 2, isBuilt: true } as const;
/** The parts of a session in order. The ones that are not built say so on the page, and don't keep a session from being done. */
const PARTS = [
  { name: 'coaching', minutes: PRACTICE_MINUTES / 2, isBuilt: false },
  MIXED,
  { name: 'vocabulary', minutes: 5, isBuilt: false },
  { name: 'experimental', minutes: 10, isBuilt: false }
] as const;

export type PartName = (typeof PARTS)[number]['name'];

/** The next session can start this long after the last one did. One that starts in the morning lasts for the day, and one in the evening is over by noon. */
const HOURS_APART = 16;
const MINUTE = 60_000;
/** A question that took longer was left open, so the rest of its time does not count as practice. */
const MOST_COUNTED = 5 * MINUTE;

export interface Progress {
  /** Whole minutes, up to the minutes of the part. */
  done: number;
  minutes: number;
}

export interface Part extends Progress {
  name: PartName;
  isBuilt: boolean;
}

export interface Today {
  /** Whether the first check is finished, which has to come before any training. */
  isReady: boolean;
  /** Whether a session is going on or done. When not, one can start. */
  hasSession: boolean;
  isDone: boolean;
  parts: Part[];
  plan: TimePlan;
  /** Whether the last six checks came out lower than the six before them. */
  isFlat: boolean;
}

/** The time that a group of practice questions took, as far as it counts, for the ones answered after `since` or for all of them. */
export const practicedMs = (since: Date | null) =>
  sql<number>`coalesce(sum(least(${practiceQuestions.timeTakenMs}, ${MOST_COUNTED})) filter (where ${practiceQuestions.answeredAt} > ${since?.toISOString() ?? '-infinity'}::timestamptz), 0)::float8`;

/** How the practice time is shared out now, and since when. Practice from before that was for another plan. */
export async function currentPlan(db: Database | Transaction, logger: Logger, userId: string): Promise<{ minutes: AreaMinutes; since: Date | null }> {
  const checks = await finishedChecks(db, logger, userId);
  const { minutes, reviews } = planTime(checks);
  const last = reviews.findLast(({ to }) => to !== null);
  const since = last ? checks.find(({ week }) => week === last.week)!.finishedAt : null;
  logger.debug({ userId, minutes, since }, 'Practice time planned');
  return { minutes, since };
}

/** When the session of today started, or null when there is none yet. */
async function currentStart(db: Database | Transaction, userId: string): Promise<Date | null> {
  const [session] = await db
    .select({ startedAt: trainingSessions.startedAt })
    .from(trainingSessions)
    .where(and(eq(trainingSessions.userId, userId), gt(trainingSessions.startedAt, sql`now() - make_interval(hours => ${HOURS_APART})`)))
    .orderBy(desc(trainingSessions.startedAt))
    .limit(1);
  return session?.startedAt ?? null;
}

/** How much of the mixed problems of today's session is done, or null without a session. */
export async function mixedProgress(db: Database, logger: Logger, userId: string): Promise<Progress | null> {
  const start = await currentStart(db, userId);
  if (!start) {
    logger.debug({ userId }, 'No session is going on');
    return null;
  }
  const [row] = await db.select({ ms: practicedMs(start) }).from(practiceQuestions).where(eq(practiceQuestions.userId, userId));
  const { minutes } = MIXED;
  const done = Math.min(minutes, Math.floor(row!.ms / MINUTE));
  logger.debug({ userId, start, ms: row!.ms, done }, 'Mixed problems counted');
  return { done, minutes };
}

/** Today's session with what is done of it, and the plan behind it. */
export async function todayOf(db: Database, logger: Logger, userId: string): Promise<Today> {
  const checks = await finishedChecks(db, logger, userId);
  const mixed = await mixedProgress(db, logger, userId);
  const parts = PARTS.map(part => ({ ...part, done: part === MIXED ? (mixed?.done ?? 0) : 0 }));
  const today = {
    isReady: checks.length > 0,
    hasSession: mixed !== null,
    isDone: parts.every(({ isBuilt, done, minutes }) => !isBuilt || done === minutes),
    parts,
    plan: planTime(checks),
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
    if (await currentStart(tx, userId)) {
      logger.debug({ userId }, 'Session is going on already');
      return;
    }
    const [session] = await tx.insert(trainingSessions).values({ userId }).returning();
    logger.debug({ userId, sessionId: session!.id }, 'Session started');
  });
}
