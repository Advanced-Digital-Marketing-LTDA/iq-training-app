import { randomInt } from 'node:crypto';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Database, Transaction } from '../db/client.js';
import { practiceQuestions, users } from '../db/schema.js';
import { PRACTICE_TYPES, type PracticeQuestion, practiceQuestion, type Question } from '../questions/index.js';
import type { RuleUse } from '../questions/question.js';
import { FIRST_STEP, levelAt, stepAfter } from './difficulty.js';
import { missedRules } from './missed-rules.js';
import { nextType, type PracticeType, RECENT } from './next-type.js';

const SEEDS = 2 ** 32;

type Row = typeof practiceQuestions.$inferSelect;

/** What the user sees before answering. The answer, the rules and the seed they follow from stay on the server. */
export type ShownQuestion = Shown<PracticeQuestion>;
type Shown<Q> = Q extends PracticeQuestion ? { id: number } & Omit<Q, 'seed' | 'answer' | 'rules'> : never;

/** What the user sees after answering. */
export interface Explanation {
  isRight: boolean;
  choice: number;
  answer: number;
  /** The rules a wrong answer missed. */
  missed: RuleUse[];
}

export type RefusalReason = 'not-found' | 'not-answered' | 'already-answered' | 'no-such-option';

/** A request that practice does not allow. */
export class PracticeRefusal extends Error {
  constructor(
    readonly reason: RefusalReason,
    questionId: number
  ) {
    super(`Practice question ${questionId}: ${reason}`);
  }
}

function refuse(logger: Logger, userId: string, questionId: number, reason: RefusalReason): never {
  const err = new PracticeRefusal(reason, questionId);
  logger.warn({ userId, questionId, reason, err }, 'Practice request refused');
  throw err;
}

const questionOf = (logger: Logger, { type, level, seed }: Row): PracticeQuestion => practiceQuestion(logger, type, level, seed);

/** The type of a stored question. The column takes any text, so it is checked here. */
function typeOf(logger: Logger, userId: string, { id, type }: Pick<Row, 'id' | 'type'>): PracticeType {
  const known = PRACTICE_TYPES.find(name => name === type);
  if (known) return known;
  const err = new Error(`Practice question ${id} has the unknown type "${type}"`);
  logger.error({ userId, questionId: id, type, err }, 'Practice question has an unknown type');
  throw err;
}

/** Names what the user gets, so that nothing a generator may add later reaches the browser. */
function shownAs(id: number, { type, level, prompt, options }: PracticeQuestion): ShownQuestion {
  // Taken apart, TypeScript no longer knows that the prompt and options belong to the type.
  return { id, type, level, prompt, options } as ShownQuestion;
}

const show = (logger: Logger, row: Row): ShownQuestion => shownAs(row.id, questionOf(logger, row));

/** The user's open question, or a new one. Practice resumes here after any break. */
export function currentQuestion(db: Database, logger: Logger, userId: string): Promise<ShownQuestion> {
  return db.transaction(async tx => {
    // One user's requests wait for each other here, so two at once get the same question.
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) {
      const err = new Error(`No user ${userId} to ask a practice question`);
      logger.error({ userId, err }, 'Practice question asked for an unknown user');
      throw err;
    }
    return (await resume(tx, logger, userId)) ?? askNew(tx, logger, userId);
  });
}

async function resume(db: Transaction, logger: Logger, userId: string): Promise<ShownQuestion | null> {
  const [row] = await db
    .update(practiceQuestions)
    .set({ shownAt: sql`clock_timestamp()`, timesShown: sql`${practiceQuestions.timesShown} + 1` })
    .where(and(eq(practiceQuestions.userId, userId), isNull(practiceQuestions.answeredAt)))
    .returning();
  if (!row) return null;
  logger.debug({ userId, questionId: row.id, timesShown: row.timesShown }, 'Practice question resumed');
  return show(logger, row);
}

/** Asks a user without an open question a new one. */
async function askNew(db: Transaction, logger: Logger, userId: string): Promise<ShownQuestion> {
  const own = eq(practiceQuestions.userId, userId);
  const done = await db.$count(practiceQuestions, own);
  const recent = await db.select({ id: practiceQuestions.id, type: practiceQuestions.type }).from(practiceQuestions).where(own).orderBy(desc(practiceQuestions.id)).limit(RECENT);
  const type = nextType(recent.map(row => typeOf(logger, userId, row)), done, items => items[randomInt(items.length)]!);
  const step = await nextStep(db, userId, type);
  const drawn = { type, step, level: levelAt(step), seed: randomInt(SEEDS) };
  const [row] = await db
    .insert(practiceQuestions)
    .values({ userId, ...drawn })
    .returning();
  logger.debug({ userId, questionId: row!.id, type, step, questionLevel: drawn.level, seed: drawn.seed }, 'Practice question asked');
  // When it can't be drawn, this throws and the question is not stored.
  return show(logger, row!);
}

/** Where the last answered question of this type leaves the user. */
async function nextStep(db: Transaction, userId: string, type: PracticeType): Promise<number> {
  const [last] = await db
    .select({ step: practiceQuestions.step, isRight: practiceQuestions.isRight })
    .from(practiceQuestions)
    .where(and(eq(practiceQuestions.userId, userId), eq(practiceQuestions.type, type)))
    .orderBy(desc(practiceQuestions.id))
    .limit(1);
  return last ? stepAfter(last.step, last.isRight!) : FIRST_STEP;
}

async function ownQuestion(db: Database, logger: Logger, userId: string, questionId: number): Promise<Row> {
  if (!Number.isSafeInteger(questionId)) refuse(logger, userId, questionId, 'not-found');
  const [row] = await db
    .select()
    .from(practiceQuestions)
    .where(and(eq(practiceQuestions.id, questionId), eq(practiceQuestions.userId, userId)));
  return row ?? refuse(logger, userId, questionId, 'not-found');
}

function explain(logger: Logger, { userId, id }: Row, question: Question, choice: number): Explanation {
  try {
    return { isRight: choice === question.answer, choice, answer: question.answer, missed: missedRules(question, choice) };
  } catch (err) {
    logger.error({ userId, questionId: id, choice, err }, 'Practice answer could not be explained');
    throw err;
  }
}

/** What the user was told when they answered. Throws when the stored result says something else, which means that the generator changed. */
function explainAnswered(logger: Logger, row: Row, question: Question, choice: number): Explanation {
  const { userId, id, isRight } = row;
  const explanation = explain(logger, row, question, choice);
  if (explanation.isRight !== isRight) {
    const err = new Error(`Practice question ${id} no longer gives the stored result`);
    logger.error({ userId, questionId: id, stored: isRight, now: explanation.isRight, err }, 'Practice question changed after it was answered');
    throw err;
  }
  return explanation;
}

/** Records the user's answer. It can't be changed, but sending the same one again gives the same result. */
export async function answerQuestion(db: Database, logger: Logger, userId: string, questionId: number, choice: number): Promise<Explanation> {
  const row = await ownQuestion(db, logger, userId, questionId);
  const question = questionOf(logger, row);
  if (!Number.isInteger(choice) || question.options[choice] === undefined) refuse(logger, userId, questionId, 'no-such-option');
  const result = explain(logger, row, question, choice);
  const [saved] = await db
    .update(practiceQuestions)
    .set({ choice, isRight: result.isRight, answeredAt: sql`clock_timestamp()`, timeTakenMs: sql`round(extract(epoch from clock_timestamp() - ${practiceQuestions.shownAt}) * 1000)` })
    .where(and(eq(practiceQuestions.id, questionId), eq(practiceQuestions.userId, userId), isNull(practiceQuestions.answeredAt)))
    .returning();
  if (saved) {
    logger.debug({ userId, questionId, choice, isRight: saved.isRight, timeTakenMs: saved.timeTakenMs }, 'Practice question answered');
    return result;
  }
  const kept = await ownQuestion(db, logger, userId, questionId);
  if (kept.choice !== choice) refuse(logger, userId, questionId, 'already-answered');
  logger.debug({ userId, questionId, choice }, 'Practice answer sent again');
  return explainAnswered(logger, kept, question, choice);
}

/** A question the user has answered, with its explanation. Refused before that, so nobody gets help first. */
export async function explainQuestion(db: Database, logger: Logger, userId: string, questionId: number): Promise<Explanation & { question: ShownQuestion }> {
  const row = await ownQuestion(db, logger, userId, questionId);
  if (row.choice === null) refuse(logger, userId, questionId, 'not-answered');
  logger.debug({ userId, questionId }, 'Practice question explained');
  const question = questionOf(logger, row);
  return { ...explainAnswered(logger, row, question, row.choice), question: shownAs(row.id, question) };
}
