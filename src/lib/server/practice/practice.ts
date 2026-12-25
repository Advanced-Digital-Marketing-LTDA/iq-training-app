import { randomInt, randomUUID } from 'node:crypto';
import { and, count, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { answerNow, lockUser } from '../db/answers.js';
import type { Database, Transaction } from '../db/client.js';
import { practiceQuestions } from '../db/schema.js';
import { drawLessonQuestion, type LessonName, type QuestionKey } from '../lessons/lessons.js';
import { inRound, storedLesson } from '../lessons/progress.js';
import { currentPlan, practicedMs } from '../planner/session.js';
import { MAX_SEED, MIN_LEVEL, PRACTICE_TYPES, type PracticeQuestion, practiceQuestion, type Question } from '../questions/index.js';
import type { RuleUse } from '../questions/question.js';
import { createRandom } from '../questions/random.js';
import { type Shown, shownAs } from '../questions/shown.js';
import { storedType } from '../questions/stored-type.js';
import { refuse as refuseRequest, type RefusalReason } from '../refusal.js';
import { FIRST_STEP, levelAt, stepAfter } from './difficulty.js';
import { missedRules } from './missed-rules.js';
import { nextType, type PracticeType } from './next-type.js';

type Row = typeof practiceQuestions.$inferSelect;

/** What the user sees before answering. */
export type ShownQuestion = Shown<PracticeQuestion> & { level: number };

/** What the user sees after answering. */
export interface Explanation {
  isRight: boolean;
  choice: number;
  answer: number;
  /** The rules a wrong answer missed. */
  missed: RuleUse[];
}

function refuse(logger: Logger, userId: string, questionId: number, reason: RefusalReason): never {
  refuseRequest(logger, 'Practice', reason, { userId, questionId });
}

const questionOf = (logger: Logger, { type, level, seed }: Pick<Row, 'type' | 'level' | 'seed'>): PracticeQuestion => practiceQuestion(logger, type, level, seed);

const show = (row: Row, question: PracticeQuestion): ShownQuestion => ({ ...shownAs(row.id, question), level: row.level });

/** The questions a user got in a lesson, or their mixed problems when there is none. */
const askedIn = (userId: string, lesson: LessonName | null) => and(eq(practiceQuestions.userId, userId), lesson ? eq(practiceQuestions.lesson, lesson) : isNull(practiceQuestions.lesson));

/** The user's open question in a lesson or, without one, among the mixed problems. When none is open, a new one. Practice resumes here after any break. */
export function currentQuestion(db: Database, logger: Logger, userId: string, lesson: LessonName | null = null): Promise<ShownQuestion> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    return (await resume(tx, logger, userId, lesson)) ?? askNew(tx, logger, userId, lesson);
  });
}

async function resume(db: Transaction, logger: Logger, userId: string, lesson: LessonName | null): Promise<ShownQuestion | null> {
  const [row] = await db
    .update(practiceQuestions)
    .set({ shownAt: sql`clock_timestamp()`, timesShown: sql`${practiceQuestions.timesShown} + 1` })
    .where(and(askedIn(userId, lesson), isNull(practiceQuestions.answeredAt)))
    .returning();
  if (!row) return null;
  logger.debug({ userId, lesson, questionId: row.id, timesShown: row.timesShown }, 'Practice question resumed');
  return show(row, questionOf(logger, row));
}

/** Asks a user without an open question a new one. */
async function askNew(db: Transaction, logger: Logger, userId: string, lesson: LessonName | null): Promise<ShownQuestion> {
  const { type, level, seed } = lesson ? await drawForLesson(db, logger, userId, lesson) : await drawMixed(db, logger, userId);
  const drawn = { type, lesson, step: await nextStep(db, userId, type), level, seed };
  // When it can't be drawn, this throws and nothing is stored.
  const question = questionOf(logger, drawn);
  const [row] = await db
    .insert(practiceQuestions)
    .values({ userId, ...drawn, optionCount: question.options.length })
    .returning();
  logger.debug({ userId, questionId: row!.id, type, lesson, step: drawn.step, questionLevel: level, seed }, 'Practice question asked');
  return show(row!, question);
}

async function drawMixed(db: Transaction, logger: Logger, userId: string): Promise<QuestionKey> {
  const { minutes, since } = await currentPlan(db, logger, userId);
  const practiced = await db
    .select({ type: practiceQuestions.type, id: sql<number>`max(${practiceQuestions.id})::float8`, spentMs: practicedMs(since) })
    .from(practiceQuestions)
    .where(askedIn(userId, null))
    .groupBy(practiceQuestions.type);
  const type = nextType(new Map(practiced.map(row => [storedType(logger, 'Practice', PRACTICE_TYPES, userId, row), { spentMs: row.spentMs, lastId: row.id }])), minutes, items => items[randomInt(items.length)]!);
  return { type, level: levelAt(await nextStep(db, userId, type)), seed: randomInt(MAX_SEED + 1) };
}

/** A lesson begins with an easy question, and goes on as near as it can to the level that the user has among the mixed problems. */
async function drawForLesson(db: Transaction, logger: Logger, userId: string, lesson: LessonName): Promise<QuestionKey> {
  const [asked] = await db.select({ answers: count() }).from(practiceQuestions).where(askedIn(userId, lesson));
  const isFirst = inRound(asked!.answers) === 0;
  return drawLessonQuestion(createRandom(randomUUID()), logger, lesson, async type => (isFirst ? MIN_LEVEL : levelAt(await nextStep(db, userId, type))));
}

/** Where the last answered mixed problem of this type leaves the user. */
async function nextStep(db: Transaction, userId: string, type: PracticeType): Promise<number> {
  const [last] = await db
    .select({ step: practiceQuestions.step, isRight: practiceQuestions.isRight })
    .from(practiceQuestions)
    .where(and(askedIn(userId, null), eq(practiceQuestions.type, type), isNotNull(practiceQuestions.answeredAt)))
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

/** Records the user's answer to a question of a lesson or, without one, of the mixed problems. It can't be changed, but sending the same one again gives the same result. */
export async function answerQuestion(db: Database, logger: Logger, userId: string, questionId: number, choice: number, lesson: LessonName | null = null): Promise<Explanation> {
  const row = await ownQuestion(db, logger, userId, questionId);
  if (row.lesson !== lesson) refuseRequest(logger, 'Practice', 'not-found', { userId, questionId, lesson, askedIn: row.lesson });
  const question = questionOf(logger, row);
  if (!Number.isInteger(choice) || question.options[choice] === undefined) refuse(logger, userId, questionId, 'no-such-option');
  const result = explain(logger, row, question, choice);
  const [saved] = await db
    .update(practiceQuestions)
    .set(answerNow(practiceQuestions.shownAt, choice, result.isRight))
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
export async function explainQuestion(db: Database, logger: Logger, userId: string, questionId: number): Promise<Explanation & { question: ShownQuestion; lesson: LessonName | null }> {
  const row = await ownQuestion(db, logger, userId, questionId);
  if (row.choice === null) refuse(logger, userId, questionId, 'not-answered');
  logger.debug({ userId, questionId }, 'Practice question explained');
  const question = questionOf(logger, row);
  return { ...explainAnswered(logger, row, question, row.choice), question: show(row, question), lesson: row.lesson === null ? null : storedLesson(logger, { ...row, lesson: row.lesson }) };
}
