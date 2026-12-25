import { randomInt } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { answerNow, lockUser } from '../db/answers.js';
import type { Database, Transaction } from '../db/client.js';
import { relationalQuestions } from '../db/schema.js';
import { levelAt, stepAfter } from '../practice/difficulty.js';
import { MAX_SEED } from '../questions/index.js';
import { type RelationalQuestion, relationalQuestion } from './relational.js';
import { type ExerciseRows, exerciseRows } from './rows.js';

type Row = typeof relationalQuestions.$inferSelect;
const QUESTIONS: ExerciseRows<Row> = exerciseRows(relationalQuestions, 'questionId', 'not-found');

/** What the user sees before answering. */
export type ShownRelational = Omit<RelationalQuestion, 'answer'> & { id: number; level: number };
export type RelationalResult = ShownRelational & { answer: number; choice: number; isRight: boolean };

/** Everyone starts at the bottom of level 3, with three premises. */
export const FIRST_RELATIONAL_STEP = 8;

function show(logger: Logger, { id, level, seed }: Row): ShownRelational {
  const { premises, asked, options } = relationalQuestion(logger, level, seed);
  return { id, level, premises, asked, options };
}

/** Where the last answer leaves the user. */
async function nextStep(db: Transaction, userId: string): Promise<number> {
  const last = await QUESTIONS.lastAnswered(db, userId);
  return last ? stepAfter(last.step, last.isRight!) : FIRST_RELATIONAL_STEP;
}

/** The user's open question, or a new one. */
export function openRelational(db: Database, logger: Logger, userId: string): Promise<ShownRelational> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    const [open] = await tx
      .update(relationalQuestions)
      .set({ shownAt: sql`clock_timestamp()`, timesShown: sql`${relationalQuestions.timesShown} + 1` })
      .where(and(eq(relationalQuestions.userId, userId), isNull(relationalQuestions.answeredAt)))
      .returning();
    const step = open?.step ?? (await nextStep(tx, userId));
    const [row] = open ? [open] : await tx.insert(relationalQuestions).values({ userId, step, level: levelAt(step), seed: randomInt(MAX_SEED + 1) }).returning();
    logger.debug({ userId, questionId: row!.id, step, questionLevel: row!.level, seed: row!.seed, timesShown: row!.timesShown }, 'Relational question shown');
    return show(logger, row!);
  });
}

/** Records the user's answer. It can't be changed, but the same one can be sent again. */
export function answerRelational(db: Database, logger: Logger, userId: string, questionId: number, choice: number): Promise<void> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    const row = await QUESTIONS.own(tx, logger, userId, questionId);
    const { options, answer } = relationalQuestion(logger, row.level, row.seed);
    if (options[choice] === undefined) QUESTIONS.refuse(logger, userId, questionId, 'no-such-option');
    if (row.choice === choice) {
      logger.debug({ userId, questionId, choice }, 'Relational answer sent again');
      return;
    }
    if (row.choice !== null) QUESTIONS.refuse(logger, userId, questionId, 'already-answered');
    const isRight = choice === answer;
    await tx.update(relationalQuestions).set(answerNow(relationalQuestions.shownAt, choice, isRight)).where(eq(relationalQuestions.id, row.id));
    logger.debug({ userId, questionId, choice, isRight }, 'Relational question answered');
  });
}

/** A question the user has answered, with the right answer. */
export async function relationalResult(db: Database, logger: Logger, userId: string, questionId: number): Promise<RelationalResult> {
  const row = await QUESTIONS.own(db, logger, userId, questionId);
  if (row.choice === null) QUESTIONS.refuse(logger, userId, questionId, 'not-answered');
  logger.debug({ userId, questionId }, 'Relational question explained');
  return { ...show(logger, row), answer: relationalQuestion(logger, row.level, row.seed).answer, choice: row.choice, isRight: row.isRight! };
}
