import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { practiceQuestions, users } from '../db/schema.js';
import { practiceQuestion } from '../testing/questions.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { FIRST_STEP, levelAt, stepAfter } from './difficulty.js';
import { areaOf } from '../questions/areas.js';
import type { PracticeType } from '../questions/index.js';
import { missedRules } from './missed-rules.js';

import { answerQuestion, currentQuestion, explainQuestion } from './practice.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

const stored = async (id: number) => (await db.select().from(practiceQuestions).where(eq(practiceQuestions.id, id)))[0]!;

/** The question behind a stored row, with its answer. */
async function solved(id: number) {
  const { type, level, seed } = await stored(id);
  return practiceQuestion(type, level, seed);
}

/** Answers the user's current question, right or wrong. */
async function answerCurrent(userId: string, isRight: boolean) {
  const { id } = await currentQuestion(db, log, userId);
  const { answer, options } = await solved(id);
  const choice = isRight ? answer : (answer + 1) % options.length;
  return { id, choice, result: await answerQuestion(db, log, userId, id, choice) };
}

let user: string;
beforeAll(async () => {
  user = await newUser();
});

describe('the current question', () => {
  it('starts at level 5 and shows the question without its answer, rules or seed', async () => {
    const shown = await currentQuestion(db, log, await newUser());
    const { type, level, prompt, options } = await solved(shown.id);
    expect(level).toBe(5);
    expect(shown).toStrictEqual({ id: shown.id, type, level, prompt, options });
    const [row] = await db.select().from(practiceQuestions).where(eq(practiceQuestions.id, shown.id));
    expect(row!.optionCount).toBe(options.length);
  });

  it('stays the same until it is answered, also from a new connection', async () => {
    const userId = await newUser();
    const first = await currentQuestion(db, log, userId);
    const elsewhere = appConnection();
    expect(await currentQuestion(elsewhere.db, elsewhere.logs.logger, userId)).toEqual(first);
    await elsewhere.pool.end();
    await answerCurrent(userId, true);
    expect((await currentQuestion(db, log, userId)).id).not.toBe(first.id);
  });

  it('is one question when two requests ask at the same time', async () => {
    const userId = await newUser();
    const asked = await Promise.all([1, 2, 3].map(() => currentQuestion(db, log, userId)));
    for (const question of asked) expect(question).toEqual(asked[0]);
    expect(await db.$count(practiceQuestions, eq(practiceQuestions.userId, userId))).toBe(1);
  });

  it('covers all four areas in every four questions that take the same time', async () => {
    const userId = await newUser();
    for (let block = 0; block < 3; block++) {
      const areas = new Set<string>();
      for (let i = 0; i < 4; i++) {
        const { id } = await answerCurrent(userId, true);
        const [row] = await db.update(practiceQuestions).set({ timeTakenMs: 1000 }).where(eq(practiceQuestions.id, id)).returning();
        areas.add(areaOf(row!.type as PracticeType));
      }
      expect(areas.size).toBe(4);
    }
  });

  it('follows the difficulty rule for each type on its own', async () => {
    const userId = await newUser();
    const steps = new Map<string, number>();
    for (let i = 0; i < 24; i++) {
      const isRight = i % 3 !== 0;
      const { id } = await answerCurrent(userId, isRight);
      // Equal times give every area its turn, and with it every type.
      const [row] = await db.update(practiceQuestions).set({ timeTakenMs: 1000 }).where(eq(practiceQuestions.id, id)).returning();
      const { type, step, level } = row!;
      expect(step).toBe(steps.get(type) ?? FIRST_STEP);
      expect(level).toBe(levelAt(step));
      steps.set(type, stepAfter(step, isRight));
    }
    expect(steps.size).toBe(10);
  });

  it('waits while another request of the same user asks', async () => {
    const userId = await newUser();
    let isAsked = false;
    const { waiting } = await db.transaction(async tx => {
      await tx.select().from(users).where(eq(users.id, userId)).for('update');
      const waiting = currentQuestion(db, log, userId).then(() => {
        isAsked = true;
      });
      await untilWaiting(tx, '%from "users"%for update%');
      expect(isAsked).toBe(false);
      return { waiting };
    });
    await waiting;
    expect(isAsked).toBe(true);
  });

  it('starts with any area, and is drawn from seeds that hardly ever repeat', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 40; i++) ids.push((await currentQuestion(db, log, await newUser())).id);
    const rows = await Promise.all(ids.map(stored));
    expect(new Set(rows.map(({ type }) => areaOf(type as PracticeType))).size).toBe(4);
    expect(new Set(rows.map(({ seed }) => seed)).size).toBeGreaterThan(38);
    expect(Math.max(...rows.map(({ seed }) => seed))).toBeGreaterThan(2 ** 31);
  });

  it('needs a user', async () => {
    const nobody = '00000000-0000-4000-8000-000000000000';
    await expect(currentQuestion(db, log, nobody)).rejects.toThrow(`No user ${nobody} to ask a question`);
    expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId: nobody, msg: 'Question asked for an unknown user' });
  });

  it('fails loudly when an earlier question has a type that practice does not know', async () => {
    const userId = await newUser();
    const { id } = await answerCurrent(userId, true);
    await db.update(practiceQuestions).set({ type: 'cube-net' }).where(eq(practiceQuestions.id, id));
    await expect(currentQuestion(db, log, userId)).rejects.toThrow(`Practice question ${id} has the unknown type "cube-net"`);
    expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, type: 'cube-net', msg: 'Practice question has an unknown type' });
    expect(await db.$count(practiceQuestions, eq(practiceQuestions.userId, userId))).toBe(1);
  });

  it('is not another user’s', async () => {
    const [mine, theirs] = [await currentQuestion(db, log, user), await currentQuestion(db, log, await newUser())];
    expect(theirs.id).not.toBe(mine.id);
  });
});

describe('answering', () => {
  it.each([true, false])('says if the answer was right (%s), and names the missed rules', async isRight => {
    const { id, choice, result } = await answerCurrent(await newUser(), isRight);
    const question = await solved(id);
    expect(result).toStrictEqual({ isRight, choice, answer: question.answer, missed: isRight ? [] : missedRules(question, choice) });
    expect(result.missed.length > 0).toBe(!isRight);
  });

  it('stores the choice and the time since the question was last shown', async () => {
    const userId = await newUser();
    const { id } = await currentQuestion(db, log, userId);
    const showedAgo = (interval: string) => db.update(practiceQuestions).set({ shownAt: sql`now() - ${interval}::interval` }).where(eq(practiceQuestions.id, id));
    await showedAgo('3 days');
    await currentQuestion(db, log, userId);
    expect(Date.now() - (await stored(id)).shownAt.getTime()).toBeLessThan(10_000);
    await showedAgo('12 seconds');
    await answerQuestion(db, log, userId, id, 0);
    const row = await stored(id);
    expect(row).toMatchObject({ choice: 0, timesShown: 2, isRight: (await solved(id)).answer === 0 });
    expect(row.timeTakenMs).toBeGreaterThanOrEqual(12_000);
    expect(row.timeTakenMs).toBeLessThan(22_000);
    expect(row.answeredAt).toBeInstanceOf(Date);
  });

  it('gives the same result when the same answer is sent again, and keeps the first record', async () => {
    const userId = await newUser();
    const { id, choice, result } = await answerCurrent(userId, false);
    const before = await stored(id);
    expect(await answerQuestion(db, log, userId, id, choice)).toEqual(result);
    expect(await stored(id)).toEqual(before);
  });

  it('refuses another answer to an answered question', async () => {
    const userId = await newUser();
    const { id, choice } = await answerCurrent(userId, false);
    const before = await stored(id);
    await expect(answerQuestion(db, log, userId, id, choice === 0 ? 1 : 0)).rejects.toMatchObject({ reason: 'already-answered' });
    expect(await stored(id)).toEqual(before);
  });

  it('takes only one of two different answers sent at the same time', async () => {
    const userId = await newUser();
    const { id } = await currentQuestion(db, log, userId);
    const results = await Promise.allSettled([0, 1].map(choice => answerQuestion(db, log, userId, id, choice)));
    expect(results.map(({ status }) => status).toSorted((a, b) => a.localeCompare(b))).toEqual(['fulfilled', 'rejected']);
    expect(results.find(({ status }) => status === 'rejected')).toMatchObject({ reason: { reason: 'already-answered' } });
    const kept = results.findIndex(({ status }) => status === 'fulfilled');
    expect((await stored(id)).choice).toBe(kept);
  });

  it('measures the time from the latest look, also when it is sent during one', async () => {
    const userId = await newUser();
    const { id } = await currentQuestion(db, log, userId);
    await db.update(practiceQuestions).set({ shownAt: sql`now() - interval '10 minutes'` }).where(eq(practiceQuestions.id, id));
    const { sent } = await db.transaction(async tx => {
      await tx.select().from(practiceQuestions).where(eq(practiceQuestions.id, id)).for('update');
      const sent = answerQuestion(db, log, userId, id, 0);
      await untilWaiting(tx, 'update "practice_questions"%');
      await tx.update(practiceQuestions).set({ shownAt: sql`clock_timestamp()` }).where(eq(practiceQuestions.id, id));
      return { sent };
    });
    await sent;
    expect((await stored(id)).timeTakenMs).toBeLessThan(5_000);
  });

  it('refuses a choice sent as text, which would be stored as wrong', async () => {
    const userId = await newUser();
    const { id } = await currentQuestion(db, log, userId);
    const choice: unknown = JSON.parse(`"${(await solved(id)).answer}"`);
    await expect(answerQuestion(db, log, userId, id, choice as number)).rejects.toMatchObject({ reason: 'no-such-option' });
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it.each([0.5, Number.NaN, 2 ** 70])('does not find question %s', async id => {
    await expect(answerQuestion(db, log, user, id, 0)).rejects.toMatchObject({ reason: 'not-found' });
    await expect(explainQuestion(db, log, user, id)).rejects.toMatchObject({ reason: 'not-found' });
  });

  it.each([-1, 99, 0.5, Number.NaN])('refuses choice %s and leaves the question open', async choice => {
    const userId = await newUser();
    const { id } = await currentQuestion(db, log, userId);
    await expect(answerQuestion(db, log, userId, id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('does not reach another user’s question', async () => {
    const { id } = await currentQuestion(db, log, user);
    await expect(answerQuestion(db, log, await newUser(), id, 0)).rejects.toMatchObject({ reason: 'not-found' });
    expect((await stored(id)).answeredAt).toBeNull();
  });
});

describe('the explanation', () => {
  it('is refused before the user has answered, and the refusal is logged', async () => {
    const userId = await newUser();
    const { id } = await currentQuestion(db, log, userId);
    await expect(explainQuestion(db, log, userId, id)).rejects.toMatchObject({ reason: 'not-answered' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, questionId: id, reason: 'not-answered', msg: 'Practice request refused' });
  });

  it('is what the answer gave', async () => {
    const userId = await newUser();
    const shown = await currentQuestion(db, log, userId);
    const { id, result } = await answerCurrent(userId, false);
    expect(await explainQuestion(db, log, userId, id)).toStrictEqual({ ...result, question: shown, lesson: null });
  });

  it('fails loudly when the question no longer gives the stored result', async () => {
    const userId = await newUser();
    const { id, choice } = await answerCurrent(userId, true);
    await db.update(practiceQuestions).set({ isRight: false }).where(eq(practiceQuestions.id, id));
    for (const again of [() => explainQuestion(db, log, userId, id), () => answerQuestion(db, log, userId, id, choice)]) {
      await expect(again()).rejects.toThrow(`Practice question ${id} no longer gives the stored result`);
      expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, stored: false, now: true, msg: 'Practice question changed after it was answered' });
    }
  });

  it('fails loudly when the stored choice is no longer an option', async () => {
    const userId = await newUser();
    const { id } = await answerCurrent(userId, false);
    await db.update(practiceQuestions).set({ choice: 99 }).where(eq(practiceQuestions.id, id));
    await expect(explainQuestion(db, log, userId, id)).rejects.toThrow('Choice 99 is not an option');
    expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, choice: 99, msg: 'Practice answer could not be explained' });
  });

  it.each([true, false])('of another user’s question is not found, whether answered (%s) or not', async isAnswered => {
    const userId = await newUser();
    const { id } = isAnswered ? await answerCurrent(userId, true) : await currentQuestion(db, log, userId);
    await expect(explainQuestion(db, log, user, id)).rejects.toMatchObject({ reason: 'not-found' });
  });
});

describe('the database', () => {
  const row = (userId: string) => ({ userId, type: 'ordering', step: 0, level: 1, seed: 0 });
  const answered = { choice: 0, isRight: true, timeTakenMs: 1, answeredAt: new Date() };

  it('keeps a user to one open question', async () => {
    const userId = await newUser();
    await db.insert(practiceQuestions).values([{ ...row(userId), ...answered }, { ...row(userId), ...answered }, row(userId)]);
    await expect(db.insert(practiceQuestions).values(row(userId))).rejects.toMatchObject({ cause: { constraint: 'practice_questions_one_open_each' } });
  });

  it.each(['choice', 'isRight', 'timeTakenMs', 'answeredAt'] as const)('refuses an answer without its %s', async missing => {
    const userId = await newUser();
    await expect(db.insert(practiceQuestions).values({ ...row(userId), ...answered, [missing]: null })).rejects.toMatchObject({ cause: { constraint: 'practice_questions_answer_whole' } });
  });

  it.each([{ step: -1 }, { level: 0 }, { seed: -1 }, { seed: 2 ** 32 }, { timesShown: 0 }, { choice: -1 }, { timeTakenMs: -1 }])('refuses %j', async bad => {
    const userId = await newUser();
    await expect(db.insert(practiceQuestions).values({ ...row(userId), ...answered, ...bad })).rejects.toMatchObject({ cause: { constraint: 'practice_questions_ranges' } });
  });

  it('forgets the questions of a deleted user', async () => {
    const userId = await newUser();
    await currentQuestion(db, log, userId);
    await db.delete(users).where(eq(users.id, userId));
    expect(await db.$count(practiceQuestions, eq(practiceQuestions.userId, userId))).toBe(0);
  });
});

describe('the log', () => {
  it('tells what was asked, answered and explained, and nothing more about the answer than whether it was right', async () => {
    const userId = await newUser();
    const own = appConnection();
    const { id } = await currentQuestion(own.db, own.logs.logger, userId);
    await currentQuestion(own.db, own.logs.logger, userId);
    for (let i = 0; i < 2; i++) await answerQuestion(own.db, own.logs.logger, userId, id, 0);
    await explainQuestion(own.db, own.logs.logger, userId, id);
    await own.pool.end();
    const { type, step, level, seed, isRight, timeTakenMs } = await stored(id);
    const lines = own.logs.lines().filter(line => line.questionId === id);
    const same = { level: 20, userId, questionId: id };
    expect(lines.map(({ time, service, pid, hostname, ...line }) => line)).toStrictEqual([
      { ...same, type, lesson: null, step, questionLevel: level, seed, msg: 'Practice question asked' },
      { ...same, lesson: null, timesShown: 2, msg: 'Practice question resumed' },
      { ...same, choice: 0, isRight, timeTakenMs, msg: 'Practice question answered' },
      { ...same, choice: 0, msg: 'Practice answer sent again' },
      { ...same, msg: 'Practice question explained' }
    ]);
  });
});
