import { eq, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LESSON_NAMES, type LessonName } from '../lessons/lessons.js';
import { practiceQuestions, users } from '../db/schema.js';
import { forSome, notWholeFrom } from '../testing/arbitraries.js';
import { practiceQuestion } from '../testing/questions.js';
import { appConnection, partsOf, pastBounds, refusesEach, untilWaiting } from '../testing/database.js';
import { FIRST_STEP, LAST_STEP, levelAt, stepAfter } from './difficulty.js';
import { areaOf } from '../questions/areas.js';
import { CHECK_TYPES, MAX_SEED, PRACTICE_TYPES, type PracticeType } from '../questions/index.js';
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

const anyNumberOfChoice = fc.nat(100);
const secondsAgo = (seconds: number) => sql`now() - make_interval(secs => ${seconds})`;
const countOf = (userId: string) => db.$count(practiceQuestions, eq(practiceQuestions.userId, userId));

describe('the current question', () => {
  it('starts at level 5 and shows the question without its answer, rules or seed', async () => {
    const shown = await currentQuestion(db, log, await newUser());
    const { type, level, prompt, options } = await solved(shown.id);
    expect(level).toBe(levelAt(FIRST_STEP));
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

  it('is one question when several requests ask at the same time', async () => {
    await forSome(fc.integer({ min: 2, max: 5 }), async requests => {
      const userId = await newUser();
      const asked = await Promise.all(Array.from({ length: requests }, () => currentQuestion(db, log, userId)));
      for (const question of asked) expect(question).toEqual(asked[0]);
      expect(await countOf(userId)).toBe(1);
    });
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
    await forSome(
      fc.array(fc.boolean(), { minLength: 24, maxLength: 24 }),
      async answers => {
        const userId = await newUser();
        const steps = new Map<string, number>();
        for (const isRight of answers) {
          const { id } = await answerCurrent(userId, isRight);
          // Equal times give every area its turn, and with it every type.
          const [row] = await db.update(practiceQuestions).set({ timeTakenMs: 1000 }).where(eq(practiceQuestions.id, id)).returning();
          const { type, step, level } = row!;
          expect(step).toBe(steps.get(type) ?? FIRST_STEP);
          expect(level).toBe(levelAt(step));
          steps.set(type, stepAfter(step, isRight));
        }
        expect(steps.size).toBe(PRACTICE_TYPES.length);
      },
      3
    );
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
    expect(Math.max(...rows.map(({ seed }) => seed))).toBeGreaterThan(MAX_SEED / 2);
  });

  it('needs a user', async () => {
    await forSome(fc.uuid({ version: 4 }), async nobody => {
      await expect(currentQuestion(db, log, nobody)).rejects.toThrow(`No user ${nobody} to ask a question`);
      expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId: nobody, msg: 'Question asked for an unknown user' });
    });
  });

  it('fails loudly when an earlier question has a type that practice does not know', async () => {
    await forSome(fc.oneof(fc.constantFrom<string>(...CHECK_TYPES), fc.stringMatching(/^[a-z]{1,12}$/)), async type => {
      fc.pre(!(PRACTICE_TYPES as readonly string[]).includes(type));
      const userId = await newUser();
      const { id } = await answerCurrent(userId, true);
      await db.update(practiceQuestions).set({ type }).where(eq(practiceQuestions.id, id));
      await expect(currentQuestion(db, log, userId)).rejects.toThrow(`Practice question ${id} has the unknown type "${type}"`);
      expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, type, msg: 'Practice question has an unknown type' });
      expect(await countOf(userId)).toBe(1);
    });
  });

  it('is not another user’s', async () => {
    const [mine, theirs] = [await currentQuestion(db, log, user), await currentQuestion(db, log, await newUser())];
    expect(theirs.id).not.toBe(mine.id);
  });
});

describe('answering', () => {
  it('says if the answer was right, and names the missed rules of a wrong one', async () => {
    await forSome(
      fc.boolean(),
      async isRight => {
        const { id, choice, result } = await answerCurrent(await newUser(), isRight);
        const question = await solved(id);
        expect(result).toStrictEqual({ isRight, choice, answer: question.answer, missed: isRight ? [] : missedRules(question, choice) });
        expect(result.missed.length > 0).toBe(!isRight);
      },
      10
    );
  });

  it('stores the choice and the time since the question was last shown', async () => {
    const before = fc.integer({ min: 60, max: 10 * 24 * 3600 });
    await forSome(fc.tuple(before, fc.integer({ min: 1, max: 3600 }), anyNumberOfChoice), async ([longAgo, seconds, pick]) => {
      const userId = await newUser();
      const { id, options } = await currentQuestion(db, log, userId);
      const showedAgo = (ago: number) => db.update(practiceQuestions).set({ shownAt: secondsAgo(ago) }).where(eq(practiceQuestions.id, id));
      await showedAgo(longAgo);
      await currentQuestion(db, log, userId);
      expect(Date.now() - (await stored(id)).shownAt.getTime()).toBeLessThan(10_000);
      await showedAgo(seconds);
      const choice = pick % options.length;
      await answerQuestion(db, log, userId, id, choice);
      const row = await stored(id);
      expect(row).toMatchObject({ choice, timesShown: 2, isRight: (await solved(id)).answer === choice });
      expect(row.timeTakenMs).toBeGreaterThanOrEqual(seconds * 1000);
      expect(row.timeTakenMs).toBeLessThan(seconds * 1000 + 10_000);
      expect(row.answeredAt).toBeInstanceOf(Date);
    });
  });

  it('gives the same result when the same answer is sent again, and keeps the first record', async () => {
    await forSome(fc.boolean(), async isRight => {
      const userId = await newUser();
      const { id, choice, result } = await answerCurrent(userId, isRight);
      const before = await stored(id);
      expect(await answerQuestion(db, log, userId, id, choice)).toEqual(result);
      expect(await stored(id)).toEqual(before);
    });
  });

  it('refuses another answer to an answered question', async () => {
    await forSome(fc.tuple(fc.boolean(), fc.nat(100)), async ([isRight, pick]) => {
      const userId = await newUser();
      const { id, choice } = await answerCurrent(userId, isRight);
      const before = await stored(id);
      const { options } = await solved(id);
      const other = (choice + 1 + (pick % (options.length - 1))) % options.length;
      await expect(answerQuestion(db, log, userId, id, other)).rejects.toMatchObject({ reason: 'already-answered' });
      expect(await stored(id)).toEqual(before);
    });
  });

  it('takes only one of two different answers sent at the same time', async () => {
    await forSome(fc.tuple(fc.nat(100), fc.nat(100)), async ([first, second]) => {
      const userId = await newUser();
      const { id, options } = await currentQuestion(db, log, userId);
      const one = first % options.length;
      const choices = [one, (one + 1 + (second % (options.length - 1))) % options.length];
      const results = await Promise.allSettled(choices.map(choice => answerQuestion(db, log, userId, id, choice)));
      expect(results.map(({ status }) => status).toSorted((a, b) => a.localeCompare(b))).toEqual(['fulfilled', 'rejected']);
      expect(results.find(({ status }) => status === 'rejected')).toMatchObject({ reason: { reason: 'already-answered' } });
      expect((await stored(id)).choice).toBe(choices[results.findIndex(({ status }) => status === 'fulfilled')]);
    });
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

  it('refuses a choice that is not an option, also one sent as text, and leaves the question open', async () => {
    const userId = await newUser();
    const { id, options } = await currentQuestion(db, log, userId);
    const asText = fc.nat(options.length - 1).map(choice => `${choice}` as unknown as number);
    await forSome(
      fc.oneof(notWholeFrom(0, options.length - 1), asText),
      async choice => {
        await expect(answerQuestion(db, log, userId, id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
        expect((await stored(id)).answeredAt).toBeNull();
      },
      30
    );
  });

  it('does not find a question that is not there', async () => {
    const { id } = await currentQuestion(db, log, user);
    await forSome(
      fc.oneof(notWholeFrom(1, 2 ** 31 - 1), fc.integer({ min: id + 1_000_000, max: 2 ** 31 - 1 })),
      async missing => {
        await expect(answerQuestion(db, log, user, missing, 0)).rejects.toMatchObject({ reason: 'not-found' });
        await expect(explainQuestion(db, log, user, missing)).rejects.toMatchObject({ reason: 'not-found' });
      },
      30
    );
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
    await forSome(fc.boolean(), async isRight => {
      const userId = await newUser();
      const shown = await currentQuestion(db, log, userId);
      const { id, result } = await answerCurrent(userId, isRight);
      expect(await explainQuestion(db, log, userId, id)).toStrictEqual({ ...result, question: shown, lesson: null });
    });
  });

  it('fails loudly when the question no longer gives the stored result', async () => {
    await forSome(fc.boolean(), async isRight => {
      const userId = await newUser();
      const { id, choice } = await answerCurrent(userId, isRight);
      await db.update(practiceQuestions).set({ isRight: !isRight }).where(eq(practiceQuestions.id, id));
      for (const again of [() => explainQuestion(db, log, userId, id), () => answerQuestion(db, log, userId, id, choice)]) {
        await expect(again()).rejects.toThrow(`Practice question ${id} no longer gives the stored result`);
        expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, stored: !isRight, now: isRight, msg: 'Practice question changed after it was answered' });
      }
    });
  });

  it('fails loudly when the stored choice is no longer an option', async () => {
    // Every question has fewer than 20 options.
    await forSome(fc.integer({ min: 20, max: 10_000 }), async choice => {
      const userId = await newUser();
      const { id } = await answerCurrent(userId, false);
      await db.update(practiceQuestions).set({ choice }).where(eq(practiceQuestions.id, id));
      await expect(explainQuestion(db, log, userId, id)).rejects.toThrow(`Choice ${choice} is not an option`);
      expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, choice, msg: 'Practice answer could not be explained' });
    });
  });

  it('to a question of a lesson is taken only as one of that lesson', async () => {
    const anyPlace = fc.constantFrom<LessonName | null>(null, ...LESSON_NAMES);
    await forSome(fc.uniqueArray(anyPlace, { minLength: 2, maxLength: 2 }), async ([asked, other]) => {
      const userId = await newUser();
      const { id } = await currentQuestion(db, log, userId, asked);
      await expect(answerQuestion(db, log, userId, id, 0, other)).rejects.toMatchObject({ reason: 'not-found' });
      await answerQuestion(db, log, userId, id, 0, asked);
      expect((await explainQuestion(db, log, userId, id)).lesson).toBe(asked);
    });
  });

  it('of another user’s question is not found, whether answered or not', async () => {
    for (const isAnswered of [true, false]) {
      const userId = await newUser();
      const { id } = isAnswered ? await answerCurrent(userId, true) : await currentQuestion(db, log, userId);
      await expect(explainQuestion(db, log, user, id)).rejects.toMatchObject({ reason: 'not-found' });
    }
  });
});

describe('the database', () => {
  const answered = { choice: 0, isRight: true, timeTakenMs: 1, answeredAt: new Date() };
  const anyRow = fc.record({ type: fc.constantFrom<string>(...PRACTICE_TYPES), step: fc.integer({ min: 0, max: LAST_STEP }), level: fc.integer({ min: 1, max: 10 }), seed: fc.integer({ min: 0, max: MAX_SEED }) });

  it('keeps a user to one open question, however many are answered', async () => {
    await forSome(fc.tuple(anyRow, fc.nat(3)), async ([row, done]) => {
      const userId = await newUser();
      await db.insert(practiceQuestions).values([...Array.from({ length: done }, () => ({ userId, ...row, ...answered })), { userId, ...row }]);
      await expect(db.insert(practiceQuestions).values({ userId, ...row })).rejects.toMatchObject({ cause: { constraint: 'practice_questions_one_open_each' } });
    });
  });

  it('refuses an answer that is not whole', async () => {
    const userId = await newUser();
    const missing = partsOf({ choice: null, isRight: null, timeTakenMs: null, answeredAt: null });
    await refusesEach(({ row, without }) => db.insert(practiceQuestions).values({ userId, ...row, ...answered, ...without }), missing.map(without => fc.record({ row: anyRow, without })), 'practice_questions_answer_whole');
  });

  it('refuses a number that is out of range', async () => {
    const userId = await newUser();
    const ways = [...pastBounds('step', 0), ...pastBounds('level', 1), ...pastBounds('seed', 0, MAX_SEED), ...pastBounds('timesShown', 1), ...pastBounds('choice', 0), ...pastBounds('timeTakenMs', 0)];
    await refusesEach(({ row, wrong }) => db.insert(practiceQuestions).values({ userId, ...row, ...answered, ...wrong }), ways.map(wrong => fc.record({ row: anyRow, wrong })), 'practice_questions_ranges');
  });

  it('forgets the questions of a deleted user', async () => {
    const userId = await newUser();
    await currentQuestion(db, log, userId);
    await db.delete(users).where(eq(users.id, userId));
    expect(await countOf(userId)).toBe(0);
  });
});

describe('the log', () => {
  it('tells what was asked, answered and explained, and nothing more about the answer than whether it was right', async () => {
    await forSome(
      fc.tuple(fc.nat(100), fc.integer({ min: 1, max: 3 })),
      async ([pick, sends]) => {
        const userId = await newUser();
        const own = appConnection();
        const { id, options } = await currentQuestion(own.db, own.logs.logger, userId);
        await currentQuestion(own.db, own.logs.logger, userId);
        const choice = pick % options.length;
        for (let i = 0; i < sends; i++) await answerQuestion(own.db, own.logs.logger, userId, id, choice);
        await explainQuestion(own.db, own.logs.logger, userId, id);
        await own.pool.end();
        const { isRight, timeTakenMs } = await stored(id);
        const lines = own.logs.lines().filter(line => line.questionId === id);
        // Asked, resumed, answered or sent again, and explained.
        expect(lines).toHaveLength(3 + sends);
        for (const line of lines) {
          expect(line).toMatchObject({ level: 20, userId, questionId: id });
          for (const hidden of ['answer', 'prompt', 'options', 'rules', 'missed']) expect(line).not.toHaveProperty(hidden);
        }
        expect(lines.filter(line => 'isRight' in line)).toMatchObject([{ choice, isRight, timeTakenMs }]);
      },
      3
    );
  });
});
