import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { relationalQuestions, users } from '../db/schema.js';
import { LAST_STEP } from '../practice/difficulty.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { answerRelational, FIRST_RELATIONAL_STEP, openRelational, relationalResult } from './questions.js';
import { MAX_RELATIONAL_LEVEL, relationalQuestion } from './relational.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

const open = (userId: string) => openRelational(db, log, userId);
const answer = (userId: string, id: number, choice: number) => answerRelational(db, log, userId, id, choice);
const stored = async (id: number) => (await db.select().from(relationalQuestions).where(eq(relationalQuestions.id, id)))[0]!;
const drawn = async (id: number) => {
  const { level, seed } = await stored(id);
  return relationalQuestion(log, level, seed);
};

/** Answers the open question and gives the step it was at. */
async function solve(userId: string, isRight: boolean) {
  const { id } = await open(userId);
  await answer(userId, id, ((await drawn(id)).answer + (isRight ? 0 : 1)) % 3);
  const row = await stored(id);
  expect(row.isRight).toBe(isRight);
  return row.step;
}

describe('a relational question', () => {
  it('starts with three premises and does not say the answer', async () => {
    const question = await open(await newUser());
    const { premises, asked, options } = await drawn(question.id);
    expect(premises).toHaveLength(3);
    expect(question).toStrictEqual({ id: question.id, level: 3, premises, asked, options });
  });

  it('stays the same until it is answered', async () => {
    const userId = await newUser();
    const first = await open(userId);
    expect(await open(userId)).toEqual(first);
    expect(await stored(first.id)).toMatchObject({ timesShown: 2, answeredAt: null });
    await answer(userId, first.id, 0);
    expect((await open(userId)).id).not.toBe(first.id);
  });

  it('takes its time from when it was last shown', async () => {
    const userId = await newUser();
    const { id } = await open(userId);
    await db.update(relationalQuestions).set({ shownAt: new Date(Date.now() - 3_600_000) }).where(eq(relationalQuestions.id, id));
    await open(userId);
    await answer(userId, id, 0);
    expect((await stored(id)).timeTakenMs).toBeLessThan(60_000);
  });

  it('gets harder step by step, and falls back by a level after a miss, for each user alone', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const steps: number[] = [];
    for (const isRight of [true, true, true, true, false, true]) steps.push(await solve(userId, isRight));
    const at = FIRST_RELATIONAL_STEP;
    expect(steps).toEqual([at, at + 1, at + 2, at + 3, at + 4, at]);
    expect((await open(userId)).level).toBe(3);
    expect(await solve(other, true)).toBe(at);
  });

  it('goes on at the top of the steps', async () => {
    const userId = await newUser();
    await db.insert(relationalQuestions).values({ userId, step: LAST_STEP, level: MAX_RELATIONAL_LEVEL, seed: 1, choice: 0, isRight: true, timeTakenMs: 1, answeredAt: new Date() });
    expect(await open(userId)).toMatchObject({ level: MAX_RELATIONAL_LEVEL });
  });

  it('is explained once it is answered', async () => {
    const userId = await newUser();
    const question = await open(userId);
    await expect(relationalResult(db, log, userId, question.id)).rejects.toMatchObject({ reason: 'not-answered' });
    const { answer: right } = await drawn(question.id);
    const choice = (right + 1) % 3;
    await answer(userId, question.id, choice);
    expect(await relationalResult(db, log, userId, question.id)).toEqual({ ...question, answer: right, choice, isRight: false });
  });

  it('is answered once, though the same answer can be sent again', async () => {
    const userId = await newUser();
    const { id } = await open(userId);
    await Promise.all([answer(userId, id, 0), answer(userId, id, 0)]);
    const before = await stored(id);
    await expect(answer(userId, id, 1)).rejects.toMatchObject({ reason: 'already-answered' });
    expect(await stored(id)).toEqual(before);
  });

  it('takes only one of its answers', async () => {
    const userId = await newUser();
    const { id } = await open(userId);
    for (const choice of [3, -1, 0.5, Number.NaN]) await expect(answer(userId, id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, questionId: id, msg: 'Exercise request refused' });
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('is not there for another user, or under another number', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const { id } = await open(other);
    for (const missing of [id, 0, Number.NaN, 1e300]) {
      await expect(answer(userId, missing, 0)).rejects.toMatchObject({ reason: 'not-found' });
      await expect(relationalResult(db, log, userId, missing)).rejects.toMatchObject({ reason: 'not-found' });
    }
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it.each([
    ['one_open', {}],
    ['answer_whole', { choice: 1 }],
    ['answer_whole', { choice: 1, isRight: true, timeTakenMs: 1 }],
    ['ranges', { step: -1 }],
    ['ranges', { step: 40 }],
    ['ranges', { level: 0 }],
    ['ranges', { level: 11 }],
    ['ranges', { seed: -1 }],
    ['ranges', { seed: 2 ** 32 }],
    ['ranges', { timesShown: 0 }],
    ['ranges', { choice: -1, isRight: false, timeTakenMs: 1, answeredAt: new Date() }],
    ['ranges', { choice: 3, isRight: false, timeTakenMs: 1, answeredAt: new Date() }],
    ['ranges', { choice: 1, isRight: false, timeTakenMs: -1, answeredAt: new Date() }]
  ])('is never stored broken: %s, %o', async (constraint, broken) => {
    const userId = await newUser();
    if (constraint === 'one_open') await open(userId);
    await expect(db.insert(relationalQuestions).values({ userId, step: 0, level: 1, seed: 1, ...broken })).rejects.toMatchObject({ cause: { constraint: `relational_questions_${constraint}` } });
  });

  it('waits while another request of the same user goes on', async () => {
    const userId = await newUser();
    const { waiting } = await db.transaction(async tx => {
      await tx.select().from(users).where(eq(users.id, userId)).for('update');
      const waiting = open(userId);
      await untilWaiting(tx, '%from "users"%for update%');
      return { waiting };
    });
    expect((await waiting).level).toBe(3);
  });
});
