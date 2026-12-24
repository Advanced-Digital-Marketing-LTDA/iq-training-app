import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { practiceQuestions, users } from '../db/schema.js';
import { practiceQuestion } from '../testing/questions.js';
import { appConnection } from '../testing/database.js';
import { FIRST_STEP, levelAt, stepAfter } from './difficulty.js';
import { missedRules } from './missed-rules.js';
import { areaOf, type PracticeType } from './next-type.js';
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

  it('covers all four areas in every four questions', async () => {
    const userId = await newUser();
    for (let block = 0; block < 3; block++) {
      const areas = new Set<string>();
      for (let i = 0; i < 4; i++) areas.add(areaOf((await stored((await answerCurrent(userId, true)).id)).type as PracticeType));
      expect(areas.size).toBe(4);
    }
  });

  it('follows the difficulty rule for each type on its own', async () => {
    const userId = await newUser();
    const steps = new Map<string, number>();
    for (let i = 0; i < 24; i++) {
      const isRight = i % 3 !== 0;
      const { type, step, level } = await stored((await answerCurrent(userId, isRight)).id);
      expect(step).toBe(steps.get(type) ?? FIRST_STEP);
      expect(level).toBe(levelAt(step));
      steps.set(type, stepAfter(step, isRight));
    }
    expect(steps.size).toBe(7);
  });

  it('needs a user', async () => {
    const nobody = '00000000-0000-4000-8000-000000000000';
    await expect(currentQuestion(db, log, nobody)).rejects.toThrow(`No user ${nobody} to ask a practice question`);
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
    const { id, result } = await answerCurrent(userId, false);
    expect(await explainQuestion(db, log, userId, id)).toEqual(result);
  });

  it.each([true, false])('of another user’s question is not found, whether answered (%s) or not', async isAnswered => {
    const userId = await newUser();
    const { id } = isAnswered ? await answerCurrent(userId, true) : await currentQuestion(db, log, userId);
    await expect(explainQuestion(db, log, user, id)).rejects.toMatchObject({ reason: 'not-found' });
  });
});

describe('the log', () => {
  it('tells what was asked and answered, but never the answer', async () => {
    const userId = await newUser();
    const own = appConnection();
    const { id } = await currentQuestion(own.db, own.logs.logger, userId);
    await currentQuestion(own.db, own.logs.logger, userId);
    await answerQuestion(own.db, own.logs.logger, userId, id, 0);
    await own.pool.end();
    const { type, step, level, seed } = await stored(id);
    const lines = own.logs.lines().filter(line => line.questionId === id);
    expect(lines).toMatchObject([
      { level: 20, userId, type, step, questionLevel: level, seed, msg: 'Practice question asked' },
      { level: 20, userId, timesShown: 2, msg: 'Practice question resumed' },
      { level: 20, userId, choice: 0, msg: 'Practice question answered' }
    ]);
    for (const line of lines) expect(line).not.toHaveProperty('answer');
  });
});
