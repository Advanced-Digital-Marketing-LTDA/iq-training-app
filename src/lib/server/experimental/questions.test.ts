import { eq } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { relationalQuestions, users } from '../db/schema.js';
import { LAST_STEP, levelAt } from '../practice/difficulty.js';
import { MAX_SEED } from '../questions/index.js';
import { forSome, notWholeFrom } from '../testing/arbitraries.js';
import { appConnection, refusesEach, untilWaiting } from '../testing/database.js';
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

const anyChoice = fc.integer({ min: 0, max: 2 });
const notAChoice = notWholeFrom(0, 2);
/** A number under which the user has no question. */
const noSuchId = fc.oneof(notWholeFrom(1, 2 ** 31), fc.integer({ min: 2 ** 30, max: 2 ** 31 }));
/** A question that could be stored. */
const row = (userId: string) => ({ userId, step: 0, level: 1, seed: 1 });

describe('a relational question', () => {
  it('starts with three premises and does not say the answer', async () => {
    const question = await open(await newUser());
    const { premises, asked, options } = await drawn(question.id);
    expect(premises).toHaveLength(3);
    expect(question).toStrictEqual({ id: question.id, level: 3, premises, asked, options });
  });

  it('stays the same until it is answered', async () => {
    await forSome(fc.record({ opens: fc.integer({ min: 2, max: 4 }), choice: anyChoice }), async ({ opens, choice }) => {
      const userId = await newUser();
      const first = await open(userId);
      for (let shown = 1; shown < opens; shown++) expect(await open(userId)).toEqual(first);
      expect(await stored(first.id)).toMatchObject({ timesShown: opens, answeredAt: null });
      await answer(userId, first.id, choice);
      expect((await open(userId)).id).not.toBe(first.id);
    });
  });

  it('takes its time from when it was last shown', async () => {
    await forSome(fc.integer({ min: 1, max: 1000 }), async hours => {
      const userId = await newUser();
      const { id } = await open(userId);
      await db.update(relationalQuestions).set({ shownAt: new Date(Date.now() - hours * 3_600_000) }).where(eq(relationalQuestions.id, id));
      await open(userId);
      await answer(userId, id, 0);
      expect((await stored(id)).timeTakenMs).toBeLessThan(60_000);
    });
  });

  it('gets harder after a right answer, and a level easier after a miss, as far as the levels go', async () => {
    await forSome(
      fc.record({ step: fc.integer({ min: 0, max: LAST_STEP }), isRight: fc.boolean() }),
      async ({ step, isRight }) => {
        const userId = await newUser();
        const level = levelAt(step);
        await db.insert(relationalQuestions).values({ userId, step, level, seed: 1, choice: 0, isRight, timeTakenMs: 1, answeredAt: new Date() });
        const next = await open(userId);
        const reached = (await stored(next.id)).step;
        expect(next.level).toBe(levelAt(reached));
        if (isRight) expect(reached).toBe(Math.min(step + 1, LAST_STEP));
        else {
          expect(next.level).toBe(Math.max(level - 1, 1));
          expect(reached).toBeLessThanOrEqual(step);
        }
      },
      30
    );
  });

  it('follows the last answer of the same user alone', async () => {
    await forSome(fc.array(fc.boolean(), { minLength: 2, maxLength: 5 }), async answers => {
      const [userId, other] = [await newUser(), await newUser()];
      const steps: number[] = [];
      for (const isRight of [...answers, true]) steps.push(await solve(userId, isRight));
      expect(steps[0]).toBe(FIRST_RELATIONAL_STEP);
      for (const [i, isRight] of answers.entries()) expect(steps[i + 1]! > steps[i]!).toBe(isRight);
      expect(await solve(other, true)).toBe(FIRST_RELATIONAL_STEP);
    });
  });

  it('is explained once it is answered', async () => {
    await forSome(anyChoice, async choice => {
      const userId = await newUser();
      const question = await open(userId);
      await expect(relationalResult(db, log, userId, question.id)).rejects.toMatchObject({ reason: 'not-answered' });
      const { answer: right } = await drawn(question.id);
      await answer(userId, question.id, choice);
      expect(await relationalResult(db, log, userId, question.id)).toEqual({ ...question, answer: right, choice, isRight: choice === right });
    });
  });

  it('is answered once, though the same answer can be sent again', async () => {
    await forSome(fc.shuffledSubarray([0, 1, 2], { minLength: 2, maxLength: 2 }), async ([choice, other]) => {
      const userId = await newUser();
      const { id } = await open(userId);
      await Promise.all([answer(userId, id, choice!), answer(userId, id, choice!)]);
      const before = await stored(id);
      await expect(answer(userId, id, other!)).rejects.toMatchObject({ reason: 'already-answered' });
      expect(await stored(id)).toEqual(before);
    });
  });

  it('takes only one of its answers', async () => {
    const userId = await newUser();
    const { id } = await open(userId);
    await forSome(
      notAChoice,
      async choice => {
        await expect(answer(userId, id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
        expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, questionId: id, msg: 'Exercise request refused' });
      },
      20
    );
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('is not there for another user, or under another number', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const theirs = (await open(other)).id;
    await forSome(
      fc.oneof(fc.constant(theirs), noSuchId),
      async missing => {
        await expect(answer(userId, missing, 0)).rejects.toMatchObject({ reason: 'not-found' });
        await expect(relationalResult(db, log, userId, missing)).rejects.toMatchObject({ reason: 'not-found' });
      },
      20
    );
    expect((await stored(theirs)).answeredAt).toBeNull();
  });

  it('is open only once for a user', async () => {
    const userId = await newUser();
    await open(userId);
    await refusesEach(change => db.insert(relationalQuestions).values({ ...row(userId), ...change }), fc.record({ step: fc.integer({ min: 0, max: LAST_STEP }) }), 'relational_questions_one_open');
  });

  it('keeps an answer whole', async () => {
    const userId = await newUser();
    const answered = { choice: 1, isRight: true, timeTakenMs: 1, answeredAt: new Date() };
    const parts = fc.subarray(Object.entries(answered), { minLength: 1, maxLength: 3 }).map(entries => Object.fromEntries(entries));
    await refusesEach(change => db.insert(relationalQuestions).values({ ...row(userId), ...change }), parts, 'relational_questions_answer_whole');
  });

  it('is never stored out of range', async () => {
    const userId = await newUser();
    const answered = { choice: 1, isRight: false, timeTakenMs: 1, answeredAt: new Date() };
    const beyond = (min: number, max: number) => fc.oneof(fc.integer({ min: min - 1000, max: min - 1 }), fc.integer({ min: max + 1, max: max + 1000 }));
    const below = (min: number) => fc.integer({ min: min - 1000, max: min - 1 });
    const broken = fc.oneof(
      fc.record({ step: beyond(0, LAST_STEP) }),
      fc.record({ level: beyond(1, MAX_RELATIONAL_LEVEL) }),
      fc.record({ seed: beyond(0, MAX_SEED) }),
      fc.record({ timesShown: below(1) }),
      fc.record({ choice: beyond(0, 2) }),
      fc.record({ timeTakenMs: below(0) })
    );
    await refusesEach(change => db.insert(relationalQuestions).values({ ...row(userId), ...answered, ...change }), broken, 'relational_questions_ranges');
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
