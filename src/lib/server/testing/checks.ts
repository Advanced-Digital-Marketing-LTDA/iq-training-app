import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { answerCheck, currentCheckQuestion, startCheck } from '../checks/checks.js';
import type { Database } from '../db/client.js';
import { checkQuestions, checks } from '../db/schema.js';
import { checkQuestion } from './questions.js';

export type IsRight = (place: number, level: number, type: string) => boolean;

export const solved = ({ type, level, seed }: { type: string; level: number; seed: number }) => checkQuestion(type, level, seed);

/** Takes checks for the users of a test. */
export function checkTaker(db: Database, log: Logger) {
  const questionsOf = (checkId: number) => db.select().from(checkQuestions).where(eq(checkQuestions.checkId, checkId)).orderBy(asc(checkQuestions.place));

  /** Answers the open question, right or wrong. */
  async function answerNext(userId: string, isRight = true) {
    const { question } = (await currentCheckQuestion(db, log, userId))!;
    const [row] = await db.select().from(checkQuestions).where(eq(checkQuestions.id, question.id));
    const { answer, options } = solved(row!);
    const choice = isRight ? answer : (answer + 1) % options.length;
    return { id: question.id, choice, ...(await answerCheck(db, log, userId, question.id, choice)) };
  }

  /** Answers all but `left` of the open questions directly in the database, right as far as `isRight` says so. */
  async function answerRest(userId: string, isRight: IsRight, left = 0) {
    const [open] = await db.select().from(checks).where(and(eq(checks.userId, userId), isNull(checks.finishedAt)));
    const questions = (await questionsOf(open!.id)).filter(({ answeredAt }) => answeredAt === null);
    for (const row of questions.slice(0, questions.length - Math.max(left, 1))) {
      const right = isRight(row.place, row.level, row.type);
      const { answer, options } = solved(row);
      await db
        .update(checkQuestions)
        .set({ shownAt: sql`now()`, timesShown: 1, answeredAt: sql`now()`, timeTakenMs: 1, isRight: right, choice: right ? answer : (answer + 1) % options.length })
        .where(eq(checkQuestions.id, row.id));
    }
    const last = questions.at(-1)!;
    if (left === 0) await answerNext(userId, isRight(last.place, last.level, last.type));
  }

  async function takeCheck(userId: string, isRight: IsRight = place => place % 2 === 0) {
    await startCheck(db, log, userId);
    await answerRest(userId, isRight);
  }

  /** Moves the user's checks this many days into the past. */
  const daysPass = (userId: string, days: number) => {
    const ago = sql`make_interval(hours => ${days * 24})`;
    return db.update(checks).set({ startedAt: sql`${checks.startedAt} - ${ago}`, finishedAt: sql`${checks.finishedAt} - ${ago}` }).where(eq(checks.userId, userId));
  };

  const startOnly = (userId: string) => startCheck(db, log, userId);

  return { startOnly, questionsOf, answerNext, answerRest, takeCheck, daysPass };
}
