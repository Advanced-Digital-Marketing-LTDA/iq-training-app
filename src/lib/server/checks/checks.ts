import { randomUUID } from 'node:crypto';
import { and, asc, count, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { isRising } from '../../checks/words.js';
import { answerNow, lockUser } from '../db/answers.js';
import type { Database, Transaction } from '../db/client.js';
import { checkQuestions, checks } from '../db/schema.js';
import type { AreaCheck } from '../planner/time.js';
import { areaOf } from '../questions/areas.js';
import { CHECK_TYPES, type CheckQuestion, checkQuestion } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { type Shown, shownAs } from '../questions/shown.js';
import { storedType } from '../questions/stored-type.js';
import { refuse } from '../refusal.js';
import { drawQuestions, isSealed, planCheck, questionCount } from './plan.js';
import { canEnd, isExtra, nextCheck, type TakenCheck } from './schedule.js';
import { type Trend, trendOf } from './score.js';

const DAY = 24 * 60 * 60;
const WEEK = 7 * DAY;

type Row = typeof checkQuestions.$inferSelect;

/** The question of a check to answer now. */
export interface OpenQuestion {
  /** Counted from 1. */
  place: number;
  count: number;
  question: Shown<CheckQuestion>;
}

export interface Overview {
  /** The check the user is in the middle of. */
  open: { done: number; count: number } | null;
  /** The check to start next: now when it opens in 0 days. Null during a check and after the last one. */
  next: { count: number; opensInDays: number } | null;
  /** Whether the next check comes after week 12, when the program could have ended. */
  isExtended: boolean;
  /** Null until the first check is finished. */
  trend: Omit<Trend, 'ability'> | null;
}

const isOpenFor = (userId: string) => and(eq(checks.userId, userId), isNull(checks.finishedAt));

/** Whether the answer in a finished check was right. Throws when there is none, which would otherwise count as a wrong answer. */
function resultOf(logger: Logger, userId: string, { id, isRight }: Pick<Row, 'id' | 'isRight'>): boolean {
  if (isRight !== null) return isRight;
  const err = new Error(`Check question ${id} has no answer, but its check is finished`);
  logger.error({ userId, questionId: id, err }, 'Finished check has a question without an answer');
  throw err;
}

/** The answers of every finished check, from which the score and the plan are worked out each time. */
export async function finishedChecks(db: Database | Transaction, logger: Logger, userId: string): Promise<AreaCheck[]> {
  const rows = await db
    .select({ week: checks.week, finishedAt: checks.finishedAt, id: checkQuestions.id, type: checkQuestions.type, level: checkQuestions.level, options: checkQuestions.optionCount, isRight: checkQuestions.isRight })
    .from(checkQuestions)
    .innerJoin(checks, eq(checks.id, checkQuestions.checkId))
    .where(and(eq(checks.userId, userId), isNotNull(checks.finishedAt)))
    .orderBy(asc(checks.week), asc(checkQuestions.place));
  const byWeek = Map.groupBy(rows, ({ week }) => week);
  return [...byWeek].map(([week, answers]) => ({
    week,
    finishedAt: answers[0]!.finishedAt!,
    answers: answers.map(row => {
      const type = storedType(logger, 'Check', CHECK_TYPES, userId, row);
      return { area: areaOf(type), level: row.level, isSealed: isSealed(type), options: row.options, isRight: resultOf(logger, userId, row) };
    })
  }));
}

/** The check to take next, and how many days are left until it opens. Weeks count from the start of the first check. */
async function upcoming(db: Database | Transaction, logger: Logger, userId: string): Promise<{ check: TakenCheck; opensInDays: number; isExtended: boolean } | null> {
  const taken = await db
    .select({ week: checks.week, isLong: checks.isLong, finishedAt: checks.finishedAt, age: sql<number>`extract(epoch from now() - ${checks.startedAt})::float8` })
    .from(checks)
    .where(eq(checks.userId, userId))
    .orderBy(asc(checks.week));
  const age = taken[0]?.age ?? 0;
  const last = taken.at(-1);
  const isClear = last !== undefined && last.finishedAt !== null && canEnd(last) && isRising(trendOf(await finishedChecks(db, logger, userId)).gain!);
  const check = nextCheck(Math.floor(age / WEEK), taken, isClear);
  return check && { check, opensInDays: Math.max(0, Math.ceil((check.week * WEEK - age) / DAY)), isExtended: isExtra(check) };
}

/** Starts the check that is due, or goes on with the one that is open. */
export function startCheck(db: Database, logger: Logger, userId: string): Promise<void> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    const [open] = await tx.select({ id: checks.id }).from(checks).where(isOpenFor(userId));
    if (open) {
      logger.debug({ userId, checkId: open.id }, 'Check is open already');
      return;
    }
    const next = await upcoming(tx, logger, userId);
    if (!next || next.opensInDays > 0) return refuse(logger, 'Check', 'not-due', { userId });
    const { week, isLong } = next.check;
    const finished = await finishedChecks(tx, logger, userId);
    const random = createRandom(randomUUID());
    const plan = planCheck(random, next.check, finished.length === 0 ? null : trendOf(finished).ability);
    const [check] = await tx.insert(checks).values({ userId, week, isLong }).returning();
    const checkId = check!.id;
    // Every question is drawn here, so a check with one that can't be drawn never starts.
    const questions = drawQuestions(logger, random, plan).map((drawn, i) => ({ checkId, place: i + 1, ...drawn }));
    await tx.insert(checkQuestions).values(questions);
    logger.debug({ userId, checkId, week, isLong, count: plan.length }, 'Check started');
  });
}

/** The first question of the open check without an answer, or null when no check is open. The clock of the question starts here. */
export function currentCheckQuestion(db: Database, logger: Logger, userId: string): Promise<OpenQuestion | null> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    const [next] = await tx
      .select({ id: checkQuestions.id })
      .from(checkQuestions)
      .innerJoin(checks, eq(checks.id, checkQuestions.checkId))
      .where(and(isOpenFor(userId), isNull(checkQuestions.answeredAt)))
      .orderBy(asc(checkQuestions.place))
      .limit(1);
    if (!next) {
      logger.debug({ userId }, 'No check is open');
      return null;
    }
    const [row] = await tx
      .update(checkQuestions)
      .set({ shownAt: sql`clock_timestamp()`, timesShown: sql`${checkQuestions.timesShown} + 1` })
      .where(eq(checkQuestions.id, next.id))
      .returning();
    const { id, checkId, place, timesShown } = row!;
    logger.debug({ userId, checkId, questionId: id, place, timesShown }, 'Check question shown');
    const total = await tx.$count(checkQuestions, eq(checkQuestions.checkId, checkId));
    return { place, count: total, question: shownAs(id, questionOf(logger, userId, row!)) };
  });
}

/** The question of a row. Throws when its generator changed how many options it has, because the score counts on the number that was stored. */
function questionOf(logger: Logger, userId: string, { id, type, level, seed, optionCount }: Row): CheckQuestion {
  const question = checkQuestion(logger, type, level, seed);
  if (question.options.length === optionCount) return question;
  const err = new Error(`Check question ${id} no longer has its ${optionCount} options`);
  logger.error({ userId, questionId: id, stored: optionCount, now: question.options.length, err }, 'Check question changed after it was set');
  throw err;
}

/**
 * Records the user's answer. It can't be changed, but sending the same one again is fine. Neither the result nor the log says whether it was right.
 */
export function answerCheck(db: Database, logger: Logger, userId: string, questionId: number, choice: number): Promise<{ isFinished: boolean }> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    const refuseAnswer = (reason: Parameters<typeof refuse>[2]): never => refuse(logger, 'Check', reason, { userId, questionId });
    if (!Number.isSafeInteger(questionId)) refuseAnswer('not-found');
    const [found] = await tx
      .select({ row: checkQuestions, finishedAt: checks.finishedAt })
      .from(checkQuestions)
      .innerJoin(checks, eq(checks.id, checkQuestions.checkId))
      .where(and(eq(checkQuestions.id, questionId), eq(checks.userId, userId), isNotNull(checkQuestions.shownAt)));
    const { row, finishedAt } = found ?? refuseAnswer('not-found');
    const { checkId } = row;
    const { options, answer } = questionOf(logger, userId, row);
    if (!Number.isInteger(choice) || options[choice] === undefined) refuseAnswer('no-such-option');
    if (row.choice !== null) {
      if (row.choice !== choice) refuseAnswer('already-answered');
      logger.debug({ userId, checkId, questionId, choice }, 'Check answer sent again');
      return { isFinished: finishedAt !== null };
    }
    const [saved] = await tx
      .update(checkQuestions)
      .set(answerNow(checkQuestions.shownAt, choice, choice === answer))
      .where(eq(checkQuestions.id, questionId))
      .returning();
    logger.debug({ userId, checkId, questionId, choice, timeTakenMs: saved!.timeTakenMs }, 'Check question answered');
    const isFinished = (await tx.$count(checkQuestions, and(eq(checkQuestions.checkId, checkId), isNull(checkQuestions.answeredAt)))) === 0;
    if (isFinished) {
      const [check] = await tx.update(checks).set({ finishedAt: sql`clock_timestamp()` }).where(eq(checks.id, checkId)).returning();
      const days = Math.floor((check!.finishedAt!.getTime() - check!.startedAt.getTime()) / 1000 / DAY);
      // Its answers all count for the week it started in, so one that took longer blurs the trend.
      if (days < 7) logger.debug({ userId, checkId, days }, 'Check finished');
      else logger.warn({ userId, checkId, days }, 'Check finished more than a week after it started');
    }
    return { isFinished };
  });
}

/** The open or next check. */
async function checkState(db: Database, logger: Logger, userId: string): Promise<Omit<Overview, 'trend'>> {
  const [open] = await db
    .select({ done: count(checkQuestions.answeredAt), count: count() })
    .from(checks)
    .innerJoin(checkQuestions, eq(checkQuestions.checkId, checks.id))
    .where(isOpenFor(userId))
    .groupBy(checks.id);
  const next = open ? null : await upcoming(db, logger, userId);
  logger.debug({ userId, open: open ?? null, next }, 'Checks looked up');
  return {
    open: open ?? null,
    next: next && { count: questionCount(next.check), opensInDays: next.opensInDays },
    isExtended: next?.isExtended ?? false
  };
}

/** Where the user stands: the open or next check, and the points gained so far. */
export const checkOverview = async (db: Database, logger: Logger, userId: string): Promise<Overview> => ({ ...(await checkState(db, logger, userId)), trend: await scoreOf(db, logger, userId) });

/** Whether there is a check to take now: one that is open, or one that can start. */
export async function checkToTake(db: Database, logger: Logger, userId: string): Promise<'open' | 'due' | null> {
  const { open, next } = await checkState(db, logger, userId);
  if (open) return 'open';
  return next?.opensInDays === 0 ? 'due' : null;
}

/** The points gained so far, or null before the first check is finished. */
export async function scoreOf(db: Database, logger: Logger, userId: string): Promise<Overview['trend']> {
  const finished = await finishedChecks(db, logger, userId);
  if (finished.length === 0) return null;
  const { gain, checks: each } = trendOf(finished);
  logger.debug({ userId, checks: finished.length, gain }, 'Checks scored');
  return { gain, checks: each };
}
