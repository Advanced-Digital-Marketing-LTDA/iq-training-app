import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { checkQuestions, checks, practiceQuestions, users } from '../db/schema.js';
import { CHECK_TYPES } from '../questions/index.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { checkQuestion } from '../testing/questions.js';
import { answerCheck, checkOverview, currentCheckQuestion, startCheck } from './checks.js';
import { isSealed } from './plan.js';
import { trendOf } from './score.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

const checksOf = (userId: string) => db.select().from(checks).where(eq(checks.userId, userId)).orderBy(asc(checks.week));
const questionsOf = (checkId: number) => db.select().from(checkQuestions).where(eq(checkQuestions.checkId, checkId)).orderBy(asc(checkQuestions.place));
const stored = async (id: number) => (await db.select().from(checkQuestions).where(eq(checkQuestions.id, id)))[0]!;
const solved = ({ type, level, seed }: { type: string; level: number; seed: number }) => checkQuestion(type, level, seed);

/** Answers the open question, right or wrong. */
async function answerNext(userId: string, isRight = true) {
  const { question } = (await currentCheckQuestion(db, log, userId))!;
  const { answer, options } = solved(await stored(question.id));
  const choice = isRight ? answer : (answer + 1) % options.length;
  return { id: question.id, choice, ...(await answerCheck(db, log, userId, question.id, choice)) };
}

/** Answers all but `left` of the open questions directly in the database, right as far as `isRight` says so. */
async function answerRest(userId: string, isRight: (place: number, level: number) => boolean, left = 0) {
  const [open] = await db.select().from(checks).where(and(eq(checks.userId, userId), isNull(checks.finishedAt)));
  const questions = (await questionsOf(open!.id)).filter(({ answeredAt }) => answeredAt === null);
  for (const row of questions.slice(0, questions.length - Math.max(left, 1))) {
    const right = isRight(row.place, row.level);
    const { answer, options } = solved(row);
    await db
      .update(checkQuestions)
      .set({ shownAt: sql`now()`, timesShown: 1, answeredAt: sql`now()`, timeTakenMs: 1, isRight: right, choice: right ? answer : (answer + 1) % options.length })
      .where(eq(checkQuestions.id, row.id));
  }
  if (left === 0) await answerNext(userId, isRight(questions.at(-1)!.place, questions.at(-1)!.level));
}

/** Moves everything the user did this many days into the past. */
const daysPass = (userId: string, days: number) => db.update(checks).set({ startedAt: sql`${checks.startedAt} - make_interval(hours => ${days * 24})` }).where(eq(checks.userId, userId));

async function takeCheck(userId: string, isRight: (place: number, level: number) => boolean = place => place % 2 === 0) {
  await startCheck(db, log, userId);
  await answerRest(userId, isRight);
}

describe('starting a check', () => {
  it('sets the 60 questions of the first check, and nothing of them is shown or answered', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const [check] = await checksOf(userId);
    expect(check).toMatchObject({ week: 0, isLong: true, finishedAt: null });
    const questions = await questionsOf(check!.id);
    expect(questions.map(({ place }) => place)).toEqual(Array.from({ length: 60 }, (_, i) => i + 1));
    expect(new Set(questions.map(({ type }) => type))).toEqual(new Set(CHECK_TYPES));
    const levels = questions.map(({ level }) => level);
    expect([Math.min(...levels), Math.max(...levels)]).toEqual([1, 10]);
    for (const row of questions) {
      expect(row).toMatchObject({ shownAt: null, timesShown: 0, choice: null });
      expect(row.optionCount).toBe(solved(row).options.length);
    }
  });

  it('goes on with the open check instead of making another, also when two requests come at once', async () => {
    const userId = await newUser();
    await Promise.all([1, 2, 3].map(() => startCheck(db, log, userId)));
    await daysPass(userId, 8);
    await startCheck(db, log, userId);
    expect(await checksOf(userId)).toHaveLength(1);
  });

  it('is refused until the next week, and then gives 20 questions around what the user can do, without sealed types', async () => {
    const [strong, weak] = [await newUser(), await newUser()];
    const levels: number[] = [];
    for (const userId of [strong, weak]) {
      await takeCheck(userId, (_, level) => level <= (userId === strong ? 8 : 2));
      await expect(startCheck(db, log, userId)).rejects.toMatchObject({ reason: 'not-due' });
      await daysPass(userId, 6);
      await expect(startCheck(db, log, userId)).rejects.toMatchObject({ reason: 'not-due' });
      await daysPass(userId, 1);
      await startCheck(db, log, userId);
      const second = (await checksOf(userId))[1]!;
      expect(second).toMatchObject({ week: 1, isLong: false });
      const questions = await questionsOf(second.id);
      expect(questions).toHaveLength(20);
      expect(questions.some(({ type }) => isSealed(type as (typeof CHECK_TYPES)[number]))).toBe(false);
      levels.push(questions.reduce((sum, { level }) => sum + level, 0) / 20);
    }
    expect(levels[0]! - levels[1]!).toBeGreaterThan(3);
  });

  it('brings the sealed types in weeks 0, 6 and 12 only, and ends after that', async () => {
    const userId = await newUser();
    for (let week = 0; week <= 12; week++) {
      await takeCheck(userId);
      const check = (await checksOf(userId)).at(-1)!;
      const types = (await questionsOf(check.id)).map(({ type }) => type as (typeof CHECK_TYPES)[number]);
      expect(check).toMatchObject({ week, isLong: week % 6 === 0 });
      expect([types.length, types.some(isSealed)]).toEqual(week % 6 === 0 ? [60, true] : [20, false]);
      await daysPass(userId, 7);
    }
    await expect(startCheck(db, log, userId)).rejects.toMatchObject({ reason: 'not-due' });
    expect((await checkOverview(db, log, userId)).next).toBeNull();
  }, 60_000);

  it('needs a user', async () => {
    const nobody = '00000000-0000-4000-8000-000000000000';
    await expect(startCheck(db, log, nobody)).rejects.toThrow(`No user ${nobody}`);
  });
});

describe('the open question', () => {
  it('is none without an open check', async () => {
    const userId = await newUser();
    expect(await currentCheckQuestion(db, log, userId)).toBeNull();
    await takeCheck(userId);
    expect(await currentCheckQuestion(db, log, userId)).toBeNull();
  });

  it('is shown without its answer, rules, seed or level, and stays until it is answered', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const first = (await currentCheckQuestion(db, log, userId))!;
    const row = await stored(first.question.id);
    const { type, prompt, options } = solved(row);
    expect(first).toStrictEqual({ place: 1, count: 60, question: { id: row.id, type, prompt, options } });
    expect(await currentCheckQuestion(db, log, userId)).toEqual(first);
    expect((await stored(row.id)).timesShown).toBe(2);
    await db.update(checkQuestions).set({ shownAt: sql`now() - interval '3 days'` }).where(eq(checkQuestions.id, row.id));
    await currentCheckQuestion(db, log, userId);
    expect(Date.now() - (await stored(row.id)).shownAt!.getTime()).toBeLessThan(10_000);
    await answerNext(userId);
    expect(await currentCheckQuestion(db, log, userId)).toMatchObject({ place: 2, count: 60 });
  });

  it('is not another user’s', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    expect(await currentCheckQuestion(db, log, await newUser())).toBeNull();
  });
});

describe('answering a check', () => {
  it.each([true, false])('stores the answer and its time, and says nothing about whether it was right (%s)', async isRight => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { question } = (await currentCheckQuestion(db, log, userId))!;
    await db.update(checkQuestions).set({ shownAt: sql`now() - interval '12 seconds'` }).where(eq(checkQuestions.id, question.id));
    const { answer, options } = solved(await stored(question.id));
    const choice = isRight ? answer : (answer + 1) % options.length;
    expect(await answerCheck(db, log, userId, question.id, choice)).toStrictEqual({ isFinished: false });
    const row = await stored(question.id);
    expect(row).toMatchObject({ choice, isRight });
    expect(row.timeTakenMs).toBeGreaterThanOrEqual(12_000);
    expect(row.timeTakenMs).toBeLessThan(22_000);
  });

  it('finishes the check with its last answer', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    await answerRest(userId, () => true, 2);
    expect(await answerNext(userId)).toMatchObject({ isFinished: false });
    expect((await checksOf(userId))[0]!.finishedAt).toBeNull();
    const last = await answerNext(userId);
    expect(last.isFinished).toBe(true);
    const { finishedAt } = (await checksOf(userId))[0]!;
    expect(finishedAt).toBeInstanceOf(Date);
    // Sent again, it changes nothing.
    expect(await answerCheck(db, log, userId, last.id, last.choice)).toEqual({ isFinished: true });
    expect((await checksOf(userId))[0]!.finishedAt).toEqual(finishedAt);
  });

  it('takes the same answer again, and refuses another one', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { id, choice } = await answerNext(userId);
    const before = await stored(id);
    expect(await answerCheck(db, log, userId, id, choice)).toEqual({ isFinished: false });
    await expect(answerCheck(db, log, userId, id, choice === 0 ? 1 : 0)).rejects.toMatchObject({ reason: 'already-answered' });
    expect(await stored(id)).toEqual(before);
  });

  it('takes only one of two different answers sent at the same time', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { question } = (await currentCheckQuestion(db, log, userId))!;
    const results = await Promise.allSettled([0, 1].map(choice => answerCheck(db, log, userId, question.id, choice)));
    expect(results.filter(({ status }) => status === 'rejected')).toMatchObject([{ reason: { reason: 'already-answered' } }]);
    expect((await stored(question.id)).choice).toBe(results.findIndex(({ status }) => status === 'fulfilled'));
  });

  it('waits while another request of the same user is at work', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { question } = (await currentCheckQuestion(db, log, userId))!;
    const { sent } = await db.transaction(async tx => {
      await tx.select().from(users).where(eq(users.id, userId)).for('update');
      const sent = answerCheck(db, log, userId, question.id, 0);
      await untilWaiting(tx, '%from "users"%for update%');
      return { sent };
    });
    expect(await sent).toEqual({ isFinished: false });
  });

  it.each([-1, 99, 0.5, Number.NaN])('refuses choice %s, before and after the question is answered', async choice => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { question } = (await currentCheckQuestion(db, log, userId))!;
    await expect(answerCheck(db, log, userId, question.id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
    expect((await stored(question.id)).answeredAt).toBeNull();
    await answerCheck(db, log, userId, question.id, 0);
    await expect(answerCheck(db, log, userId, question.id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
  });

  it('does not find another user’s question, one that was not shown yet, or one that is not there', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { question } = (await currentCheckQuestion(db, log, userId))!;
    await expect(answerCheck(db, log, await newUser(), question.id, 0)).rejects.toMatchObject({ reason: 'not-found' });
    for (const id of [question.id + 1, 0, 0.5, Number.NaN, 2 ** 70]) await expect(answerCheck(db, log, userId, id, 0)).rejects.toMatchObject({ reason: 'not-found' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, reason: 'not-found', msg: 'Check request refused' });
    expect(await db.$count(checkQuestions, and(eq(checkQuestions.id, question.id), isNull(checkQuestions.answeredAt)))).toBe(1);
  });
});

describe('the overview', () => {
  it('offers the first check to a new user', async () => {
    expect(await checkOverview(db, log, await newUser())).toStrictEqual({ open: null, next: { isLong: true, count: 60, opensInDays: 0 }, trend: null });
  });

  it('tells how far an open check is, and scores it only when it is finished', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    await answerRest(userId, () => true, 57);
    expect(await checkOverview(db, log, userId)).toStrictEqual({ open: { done: 3, count: 60 }, next: null, trend: null });
    await answerRest(userId, place => place % 2 === 0);
    expect(await checkOverview(db, log, userId)).toMatchObject({ open: null, next: { isLong: false, count: 20, opensInDays: 7 }, trend: { gain: null, checks: [{ week: 0 }] } });
    await daysPass(userId, 5);
    expect((await checkOverview(db, log, userId)).next).toEqual({ isLong: false, count: 20, opensInDays: 2 });
    await daysPass(userId, 2);
    expect((await checkOverview(db, log, userId)).next).toEqual({ isLong: false, count: 20, opensInDays: 0 });
  });

  it('has the trend that the stored questions and choices give when they are worked out again', async () => {
    const userId = await newUser();
    await takeCheck(userId, (place, level) => level < 5 || place % 5 === 0);
    await daysPass(userId, 14);
    await takeCheck(userId, (_, level) => level < 7);
    const { trend } = await checkOverview(db, log, userId);
    const again = await Promise.all(
      (await checksOf(userId)).map(async ({ id, week }) => ({
        week,
        answers: (await questionsOf(id)).map(row => {
          const question = solved(row);
          return { level: row.level, isSealed: isSealed(question.type), options: question.options.length, isRight: row.choice === question.answer };
        })
      }))
    );
    const { gain, checks: each } = trendOf(again);
    expect(again.map(({ week }) => week)).toEqual([0, 2]);
    expect(trend).toStrictEqual({ gain, checks: each });
    expect(gain!.points).toBeGreaterThan(5);
  });

  it('is of the user’s own checks', async () => {
    await takeCheck(await newUser());
    expect((await checkOverview(db, log, await newUser())).trend).toBeNull();
  });
});

describe('a check that stays open for weeks', () => {
  it('counts for the week it started in, and is logged as late', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    await answerRest(userId, () => true, 1);
    await daysPass(userId, 22);
    await answerNext(userId);
    const [check] = await checksOf(userId);
    expect(check!.week).toBe(0);
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, checkId: check!.id, days: 22, msg: 'Check finished more than a week after it started' });
    await startCheck(db, log, userId);
    expect((await checksOf(userId)).map(({ week }) => week)).toEqual([0, 3]);
  });
});

describe('a stored check question', () => {
  it('fails loudly when its generator gives another number of options', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { question } = (await currentCheckQuestion(db, log, userId))!;
    await db.update(checkQuestions).set({ optionCount: 20 }).where(eq(checkQuestions.id, question.id));
    for (const again of [() => currentCheckQuestion(db, log, userId), () => answerCheck(db, log, userId, question.id, 0)]) {
      await expect(again()).rejects.toThrow(`Check question ${question.id} no longer has its 20 options`);
      expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: question.id, stored: 20, now: question.options.length, msg: 'Check question changed after it was set' });
    }
    expect((await stored(question.id)).answeredAt).toBeNull();
  });

  it('fails loudly when it has no answer though its check is finished', async () => {
    const userId = await newUser();
    await takeCheck(userId);
    const [check] = await checksOf(userId);
    const { id } = (await questionsOf(check!.id))[0]!;
    await db.update(checkQuestions).set({ choice: null, isRight: null, timeTakenMs: null, answeredAt: null }).where(eq(checkQuestions.id, id));
    await expect(checkOverview(db, log, userId)).rejects.toThrow(`Check question ${id} has no answer, but its check is finished`);
    expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, msg: 'Finished check has a question without an answer' });
  });

  it('fails loudly when its type is not one of a check', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { id } = await answerNext(userId);
    await answerRest(userId, () => true);
    await db.update(checkQuestions).set({ type: 'ordering' }).where(eq(checkQuestions.id, id));
    await expect(checkOverview(db, log, userId)).rejects.toThrow(`Check question ${id} has the unknown type "ordering"`);
    expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, type: 'ordering', msg: 'Check question has an unknown type' });
  });
});

describe('the database', () => {
  const check = (userId: string) => ({ userId, week: 0, isLong: true });
  const answered = { choice: 0, isRight: true, timeTakenMs: 1, answeredAt: new Date() };
  async function row() {
    const [made] = await db.insert(checks).values(check(await newUser())).returning();
    return { checkId: made!.id, place: 1, type: 'analogy', level: 1, seed: 0, optionCount: 5, shownAt: new Date(), timesShown: 1, ...answered };
  }

  it('keeps a user to one open check, and to one a week', async () => {
    const userId = await newUser();
    await db.insert(checks).values(check(userId));
    await expect(db.insert(checks).values({ ...check(userId), week: 1 })).rejects.toMatchObject({ cause: { constraint: 'checks_one_open' } });
    await expect(db.insert(checks).values({ ...check(userId), finishedAt: new Date() })).rejects.toMatchObject({ cause: { constraint: 'checks_one_a_week' } });
  });

  it.each(['choice', 'isRight', 'timeTakenMs', 'answeredAt'] as const)('refuses an answer without its %s', async missing => {
    await expect(db.insert(checkQuestions).values({ ...(await row()), [missing]: null })).rejects.toMatchObject({ cause: { constraint: 'check_questions_answer_whole' } });
  });

  it.each([{ shownAt: null }, { timesShown: 0 }, { shownAt: null, timesShown: 0 }])('refuses an answer to a question that was not shown: %j', async bad => {
    await expect(db.insert(checkQuestions).values({ ...(await row()), ...bad })).rejects.toMatchObject({ cause: { constraint: 'check_questions_shown' } });
  });

  it.each([{ place: 0 }, { level: 0 }, { seed: -1 }, { seed: 2 ** 32 }, { optionCount: 1 }, { choice: -1 }, { choice: 5 }, { timeTakenMs: -1 }])('refuses %j', async bad => {
    await expect(db.insert(checkQuestions).values({ ...(await row()), ...bad })).rejects.toMatchObject({ cause: { constraint: 'check_questions_ranges' } });
  });

  it('forgets the checks of a deleted user, and leaves practice alone', async () => {
    const userId = await newUser();
    await startCheck(db, log, userId);
    const { id } = (await checksOf(userId))[0]!;
    expect(await db.$count(practiceQuestions, eq(practiceQuestions.userId, userId))).toBe(0);
    await db.delete(users).where(eq(users.id, userId));
    expect(await db.$count(checkQuestions, eq(checkQuestions.checkId, id))).toBe(0);
  });
});

describe('the log', () => {
  it('tells what was started, shown, answered and finished, but not whether an answer was right', async () => {
    const userId = await newUser();
    const own = appConnection();
    await startCheck(own.db, own.logs.logger, userId);
    await startCheck(own.db, own.logs.logger, userId);
    const { question } = (await currentCheckQuestion(own.db, own.logs.logger, userId))!;
    for (let i = 0; i < 2; i++) await answerCheck(own.db, own.logs.logger, userId, question.id, 0);
    await answerRest(userId, () => true, 1);
    const last = (await currentCheckQuestion(own.db, own.logs.logger, userId))!.question.id;
    await answerCheck(own.db, own.logs.logger, userId, last, 0);
    await currentCheckQuestion(own.db, own.logs.logger, userId);
    await checkOverview(own.db, own.logs.logger, userId);
    await own.pool.end();
    const checkId = (await checksOf(userId))[0]!.id;
    const [first, final] = [await stored(question.id), await stored(last)];
    const same = { level: 20, userId, checkId };
    const lines = own.logs.lines().filter(line => line.userId === userId);
    expect(lines.map(({ time, service, pid, hostname, ...line }) => line)).toStrictEqual([
      { ...same, week: 0, isLong: true, count: 60, msg: 'Check started' },
      { ...same, msg: 'Check is open already' },
      { ...same, questionId: question.id, place: 1, timesShown: 1, msg: 'Check question shown' },
      { ...same, questionId: question.id, choice: 0, timeTakenMs: first.timeTakenMs, msg: 'Check question answered' },
      { ...same, questionId: question.id, choice: 0, msg: 'Check answer sent again' },
      { ...same, questionId: last, place: 60, timesShown: 1, msg: 'Check question shown' },
      { ...same, questionId: last, choice: 0, timeTakenMs: final.timeTakenMs, msg: 'Check question answered' },
      { ...same, days: 0, msg: 'Check finished' },
      { level: 20, userId, msg: 'No check is open' },
      { level: 20, userId, open: null, next: { check: { week: 1, isLong: false }, opensInDays: 7 }, msg: 'Checks looked up' },
      { level: 20, userId, checks: 1, gain: null, msg: 'Checks scored' }
    ]);
  });
});
