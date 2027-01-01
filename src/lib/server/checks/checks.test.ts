import { and, asc, eq, gt, isNull, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { checkQuestions, checks, practiceQuestions, users } from '../db/schema.js';
import { CHECK_TYPES, type CheckType, MAX_SEED } from '../questions/index.js';
import { forSome, notWholeFrom } from '../testing/arbitraries.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { checkTaker, solved } from '../testing/checks.js';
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
const stored = async (id: number) => (await db.select().from(checkQuestions).where(eq(checkQuestions.id, id)))[0]!;
const { questionsOf, answerNext, answerRest, takeCheck, daysPass } = checkTaker(db, log);

/** A new user in the first check, with the question to answer now. */
async function inCheck() {
  const userId = await newUser();
  await startCheck(db, log, userId);
  const { question } = (await currentCheckQuestion(db, log, userId))!;
  return { userId, question };
}

describe('starting a check', () => {
  it('sets all the questions of the first check, and nothing of them is shown or answered', async () => {
    await forSome(
      fc.integer({ min: 1, max: 3 }),
      async requests => {
        const userId = await newUser();
        await Promise.all(Array.from({ length: requests }, () => startCheck(db, log, userId)));
        const all = await checksOf(userId);
        expect(all).toMatchObject([{ week: 0, isLong: true, finishedAt: null }]);
        const questions = await questionsOf(all[0]!.id);
        expect(questions.map(({ place }) => place)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
        expect(new Set(questions.map(({ type }) => type))).toEqual(new Set(CHECK_TYPES));
        const levels = questions.map(({ level }) => level);
        expect([Math.min(...levels), Math.max(...levels)]).toEqual([1, 10]);
        for (const row of questions) {
          expect(row).toMatchObject({ shownAt: null, timesShown: 0, choice: null });
          expect(row.optionCount).toBe(solved(row).options.length);
        }
      },
      3
    );
  });

  it('goes on with the open check instead of making another, however late', async () => {
    await forSome(fc.integer({ min: 1, max: 400 }), async days => {
      const userId = await newUser();
      await startCheck(db, log, userId);
      await daysPass(userId, days);
      await startCheck(db, log, userId);
      expect(await checksOf(userId)).toHaveLength(1);
    });
  });

  it('is refused until the next week, and then gives fewer questions around what the user can do, without sealed types', async () => {
    const skill = fc.record({ strong: fc.integer({ min: 8, max: 10 }), weak: fc.integer({ min: 0, max: 2 }), early: fc.integer({ min: 0, max: 6 }), late: fc.integer({ min: 7, max: 41 }) });
    await forSome(
      skill,
      async ({ strong, weak, early, late }) => {
        const levels: number[] = [];
        for (const skilled of [strong, weak]) {
          const userId = await newUser();
          await takeCheck(userId, (_, level) => level <= skilled);
          await daysPass(userId, early);
          await expect(startCheck(db, log, userId)).rejects.toMatchObject({ reason: 'not-due' });
          await daysPass(userId, late - early);
          await startCheck(db, log, userId);
          const second = (await checksOf(userId))[1]!;
          expect(second).toMatchObject({ week: Math.floor(late / 7), isLong: false });
          const questions = await questionsOf(second.id);
          expect(questions).toHaveLength(20);
          expect(questions.some(({ type }) => isSealed(type as CheckType))).toBe(false);
          levels.push(questions.reduce((sum, { level }) => sum + level, 0) / 20);
        }
        expect(levels[0]! - levels[1]!).toBeGreaterThan(3);
      },
      3
    );
  });

  it('goes on after week 12 until the gain is clear, with the sealed types every six weeks', { timeout: 90_000 }, async () => {
    await forSome(
      fc.tuple(fc.integer({ min: 2, max: 5 }), fc.constantFrom(18, 24)),
      async ([usual, clear]) => {
        const userId = await newUser();
        for (let week = 0; week <= clear; week++) {
          expect((await checkOverview(db, log, userId)).isExtended).toBe(week > 12);
          // The same answers every week show no gain, until the last check shows a big one.
          await takeCheck(userId, (_, level) => level <= (week === clear ? 10 : usual));
          const check = (await checksOf(userId)).at(-1)!;
          const types = (await questionsOf(check.id)).map(({ type }) => type as CheckType);
          expect(check).toMatchObject({ week, isLong: week % 6 === 0 });
          expect([types.length, types.some(isSealed)]).toEqual([week % 12 === 0 ? 100 : week % 6 === 0 ? 60 : 20, week % 6 === 0]);
          await daysPass(userId, 7);
        }
        const { trend, next, isExtended } = await checkOverview(db, log, userId);
        expect(trend!.gain!.low).toBeGreaterThan(0);
        expect([next, isExtended]).toEqual([null, false]);
        await expect(startCheck(db, log, userId)).rejects.toMatchObject({ reason: 'not-due' });
      },
      1
    );
  });

  it('ends after week 12 when the gain is clear by then, but not before a long check shows it', async () => {
    await forSome(
      fc.tuple(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 8, max: 10 }), fc.integer({ min: 77, max: 83 })),
      async ([before, after, day]) => {
        const userId = await newUser();
        await takeCheck(userId, (_, level) => level <= before);
        await daysPass(userId, day);
        await takeCheck(userId, (_, level) => level <= after);
        expect(await checkOverview(db, log, userId)).toMatchObject({ next: { count: 100, opensInDays: 84 - day }, isExtended: false });
        await daysPass(userId, 84 - day);
        await takeCheck(userId, (_, level) => level <= after);
        expect(await checkOverview(db, log, userId)).toMatchObject({ next: null, isExtended: false });
      },
      2
    );
  });

  it('needs a user', async () => {
    await forSome(fc.uuid({ version: 4 }), nobody => expect(startCheck(db, log, nobody)).rejects.toThrow(`No user ${nobody}`));
  });
});

describe('the open question', () => {
  it('is none without an open check, and never another user’s', async () => {
    const userId = await newUser();
    expect(await currentCheckQuestion(db, log, userId)).toBeNull();
    await startCheck(db, log, userId);
    expect(await currentCheckQuestion(db, log, await newUser())).toBeNull();
    await answerRest(userId, () => true);
    expect(await currentCheckQuestion(db, log, userId)).toBeNull();
  });

  it('is shown without its answer, rules, seed or level, and stays until it is answered', async () => {
    await forSome(fc.tuple(fc.integer({ min: 2, max: 100 }), fc.integer({ min: 1, max: 300 }), fc.integer({ min: 2, max: 5 })), async ([left, days, times]) => {
      const userId = await newUser();
      await startCheck(db, log, userId);
      if (left < 100) await answerRest(userId, () => true, left);
      const first = (await currentCheckQuestion(db, log, userId))!;
      const row = await stored(first.question.id);
      const { type, prompt, options } = solved(row);
      expect(first).toStrictEqual({ place: 101 - left, count: 100, question: { id: row.id, type, prompt, options } });
      for (let i = 2; i <= times; i++) expect(await currentCheckQuestion(db, log, userId)).toEqual(first);
      expect((await stored(row.id)).timesShown).toBe(times);
      await db.update(checkQuestions).set({ shownAt: sql`now() - make_interval(days => ${days})` }).where(eq(checkQuestions.id, row.id));
      await currentCheckQuestion(db, log, userId);
      expect(Date.now() - (await stored(row.id)).shownAt!.getTime()).toBeLessThan(10_000);
      await answerNext(userId);
      expect(await currentCheckQuestion(db, log, userId)).toMatchObject({ place: 102 - left, count: 100 });
    });
  });

  it('counts the questions that the open check really has, also when a new check of that week would have more', async () => {
    await forSome(fc.integer({ min: 1, max: 99 }), async kept => {
      const userId = await newUser();
      await startCheck(db, log, userId);
      await db.delete(checkQuestions).where(and(eq(checkQuestions.checkId, (await checksOf(userId))[0]!.id), gt(checkQuestions.place, kept)));
      expect(await currentCheckQuestion(db, log, userId)).toMatchObject({ place: 1, count: kept });
      expect((await checkOverview(db, log, userId)).open).toEqual({ done: 0, count: kept });
    });
  });
});

describe('answering a check', () => {
  it('stores the answer and its time, and says nothing about whether it was right', async () => {
    await forSome(
      fc.tuple(fc.boolean(), fc.integer({ min: 1, max: 100_000 })),
      async ([isRight, seconds]) => {
        const { userId, question } = await inCheck();
        await db.update(checkQuestions).set({ shownAt: sql`now() - make_interval(secs => ${seconds})` }).where(eq(checkQuestions.id, question.id));
        const { answer, options } = solved(await stored(question.id));
        const choice = isRight ? answer : (answer + 1) % options.length;
        expect(await answerCheck(db, log, userId, question.id, choice)).toStrictEqual({ isFinished: false });
        const row = await stored(question.id);
        expect(row).toMatchObject({ choice, isRight });
        expect(row.timeTakenMs).toBeGreaterThanOrEqual(seconds * 1000);
        expect(row.timeTakenMs).toBeLessThan((seconds + 10) * 1000);
      },
      10
    );
  });

  it('finishes the check with its last answer, and no earlier', async () => {
    await forSome(fc.integer({ min: 1, max: 5 }), async left => {
      const userId = await newUser();
      await startCheck(db, log, userId);
      await answerRest(userId, () => true, left);
      for (let i = 1; i < left; i++) expect(await answerNext(userId)).toMatchObject({ isFinished: false });
      expect((await checksOf(userId))[0]!.finishedAt).toBeNull();
      const last = await answerNext(userId);
      expect(last.isFinished).toBe(true);
      const { finishedAt } = (await checksOf(userId))[0]!;
      expect(finishedAt).toBeInstanceOf(Date);
      // Sent again, it changes nothing.
      expect(await answerCheck(db, log, userId, last.id, last.choice)).toEqual({ isFinished: true });
      expect((await checksOf(userId))[0]!.finishedAt).toEqual(finishedAt);
    });
  });

  it('takes the same answer again, and refuses another one', async () => {
    await forSome(fc.tuple(fc.nat(100), fc.nat(100)), async ([pick, other]) => {
      const { userId, question } = await inCheck();
      const { length } = question.options;
      const choice = pick % length;
      expect(await answerCheck(db, log, userId, question.id, choice)).toEqual({ isFinished: false });
      const before = await stored(question.id);
      expect(await answerCheck(db, log, userId, question.id, choice)).toEqual({ isFinished: false });
      await expect(answerCheck(db, log, userId, question.id, (choice + 1 + (other % (length - 1))) % length)).rejects.toMatchObject({ reason: 'already-answered' });
      expect(await stored(question.id)).toEqual(before);
    });
  });

  it('takes only one of the different answers sent at the same time', async () => {
    await forSome(fc.uniqueArray(fc.nat(3), { minLength: 2, maxLength: 4 }), async choices => {
      const { userId, question } = await inCheck();
      const results = await Promise.allSettled(choices.map(choice => answerCheck(db, log, userId, question.id, choice)));
      expect(results.filter(({ status }) => status === 'rejected')).toMatchObject(choices.slice(1).map(() => ({ reason: { reason: 'already-answered' } })));
      expect((await stored(question.id)).choice).toBe(choices[results.findIndex(({ status }) => status === 'fulfilled')]);
    });
  });

  it('waits while another request of the same user is at work', async () => {
    await forSome(
      fc.nat(3),
      async choice => {
        const { userId, question } = await inCheck();
        const { sent } = await db.transaction(async tx => {
          await tx.select().from(users).where(eq(users.id, userId)).for('update');
          const sent = answerCheck(db, log, userId, question.id, choice);
          await untilWaiting(tx, '%from "users"%for update%');
          return { sent };
        });
        expect(await sent).toEqual({ isFinished: false });
      },
      2
    );
  });

  it('refuses a choice that is no option, before and after the question is answered', async () => {
    const { userId, question } = await inCheck();
    const bad = notWholeFrom(0, question.options.length - 1);
    const refused = (choice: number) => expect(answerCheck(db, log, userId, question.id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
    await forSome(bad, refused, 30);
    expect((await stored(question.id)).answeredAt).toBeNull();
    await answerCheck(db, log, userId, question.id, 0);
    await forSome(bad, refused, 30);
  });

  it('does not find another user’s question, one that was not shown yet, or one that is not there', async () => {
    const { userId, question } = await inCheck();
    const unshown = (await questionsOf((await checksOf(userId))[0]!.id)).map(({ id }) => id).filter(id => id !== question.id);
    const other = await newUser();
    const refused = (asker: string, id: number) => expect(answerCheck(db, log, asker, id, 0)).rejects.toMatchObject({ reason: 'not-found' });
    await refused(other, question.id);
    const notThere = fc.oneof(fc.constantFrom(...unshown), fc.maxSafeInteger().filter(id => id !== question.id), fc.double().filter(id => !Number.isSafeInteger(id)));
    await forSome(
      notThere,
      async id => {
        await refused(userId, id);
        expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, reason: 'not-found', msg: 'Check request refused' });
      },
      30
    );
    expect(await db.$count(checkQuestions, and(eq(checkQuestions.id, question.id), isNull(checkQuestions.answeredAt)))).toBe(1);
  });
});

describe('the overview', () => {
  it('offers the first check to a new user', async () => {
    expect(await checkOverview(db, log, await newUser())).toStrictEqual({ open: null, next: { count: 100, opensInDays: 0 }, isExtended: false, trend: null });
  });

  it('tells how far an open check is, scores it only when it is finished, and counts down to the next', async () => {
    await forSome(fc.tuple(fc.integer({ min: 1, max: 99 }), fc.integer({ min: 1, max: 6 }), fc.integer({ min: 2, max: 5 })), async ([done, days, every]) => {
      const userId = await newUser();
      await startCheck(db, log, userId);
      await answerRest(userId, () => true, 100 - done);
      expect(await checkOverview(db, log, userId)).toStrictEqual({ open: { done, count: 100 }, next: null, isExtended: false, trend: null });
      await answerRest(userId, place => place % every === 0);
      expect(await checkOverview(db, log, userId)).toMatchObject({ open: null, next: { count: 20, opensInDays: 7 }, trend: { gain: null, checks: [{ week: 0 }] } });
      await daysPass(userId, days);
      expect((await checkOverview(db, log, userId)).next).toEqual({ count: 20, opensInDays: 7 - days });
      await daysPass(userId, 7);
      expect((await checkOverview(db, log, userId)).next).toEqual({ count: 20, opensInDays: 0 });
    });
  });

  it('has the trend that the stored questions and choices give when they are worked out again', async () => {
    await forSome(
      fc.tuple(fc.integer({ min: 2, max: 4 }), fc.integer({ min: 8, max: 10 }), fc.integer({ min: 4, max: 20 }), fc.integer({ min: 1, max: 5 })),
      async ([before, after, luck, weeks]) => {
        const userId = await newUser();
        await takeCheck(userId, (place, level) => level <= before || place % luck === 0);
        await daysPass(userId, weeks * 7);
        await takeCheck(userId, (_, level) => level <= after);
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
        expect(again.map(({ week }) => week)).toEqual([0, weeks]);
        expect(trend).toStrictEqual({ gain, checks: each });
        expect(gain!.points).toBeGreaterThan(0);
      },
      3
    );
  });

  it('is of the user’s own checks', async () => {
    await takeCheck(await newUser());
    expect((await checkOverview(db, log, await newUser())).trend).toBeNull();
  });
});

describe('a user who comes back late', () => {
  it('is past week 12 also without a long check since then, and gets the long one only close to its week', async () => {
    // A long check is made up for within three weeks, and the last one at any time.
    const missed = fc.tuple(fc.integer({ min: 2, max: 5 }), fc.constantFrom(4, 5)).map(([six, over]) => ({ week: six * 6 + over, count: 20 }));
    const inTime = fc.tuple(fc.integer({ min: 2, max: 5 }), fc.integer({ min: 0, max: 3 })).map(([six, over]) => ({ week: six * 6 + over, count: six % 2 === 0 ? 100 : 60 })).filter(({ week }) => week > 12);
    const atLast = fc.integer({ min: 36, max: 300 }).map(week => ({ week, count: 100 }));
    await forSome(
      fc.tuple(fc.oneof(missed, inTime, atLast), fc.integer({ min: 0, max: 6 })),
      async ([{ week, count }, day]) => {
        const userId = await newUser();
        await takeCheck(userId);
        await daysPass(userId, week * 7 + day);
        expect(await checkOverview(db, log, userId)).toMatchObject({ next: { count, opensInDays: 0 }, isExtended: true });
      },
      8
    );
  });
});

describe('a check that stays open for weeks', () => {
  it('counts for the week it started in, and is logged as late after a week', async () => {
    await forSome(fc.oneof(fc.integer({ min: 0, max: 6 }), fc.integer({ min: 7, max: 400 })), async days => {
      const userId = await newUser();
      await startCheck(db, log, userId);
      await answerRest(userId, () => true, 1);
      await daysPass(userId, days);
      await answerNext(userId);
      const [check] = await checksOf(userId);
      expect(check!.week).toBe(0);
      const isLate = days >= 7;
      expect(logs.lines().at(-1)).toMatchObject({ level: isLate ? 40 : 20, userId, checkId: check!.id, days, msg: isLate ? 'Check finished more than a week after it started' : 'Check finished' });
      if (!isLate) return;
      await startCheck(db, log, userId);
      expect((await checksOf(userId)).map(({ week }) => week)).toEqual([0, Math.floor(days / 7)]);
    });
  });
});

describe('a stored check question', () => {
  it('fails loudly when its generator gives another number of options', async () => {
    await forSome(fc.integer({ min: 2, max: 40 }), async count => {
      const { userId, question } = await inCheck();
      fc.pre(count !== question.options.length);
      await db.update(checkQuestions).set({ optionCount: count }).where(eq(checkQuestions.id, question.id));
      for (const again of [() => currentCheckQuestion(db, log, userId), () => answerCheck(db, log, userId, question.id, 0)]) {
        await expect(again()).rejects.toThrow(`Check question ${question.id} no longer has its ${count} options`);
        expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: question.id, stored: count, now: question.options.length, msg: 'Check question changed after it was set' });
      }
      expect((await stored(question.id)).answeredAt).toBeNull();
    });
  });

  /** A user with a finished check, and one of its questions. */
  async function finished(place: number) {
    const userId = await newUser();
    await takeCheck(userId);
    const [check] = await checksOf(userId);
    return { userId, id: (await questionsOf(check!.id))[place]!.id };
  }

  it('fails loudly when it has no answer though its check is finished', async () => {
    await forSome(
      fc.nat(99),
      async place => {
        const { userId, id } = await finished(place);
        await db.update(checkQuestions).set({ choice: null, isRight: null, timeTakenMs: null, answeredAt: null }).where(eq(checkQuestions.id, id));
        await expect(checkOverview(db, log, userId)).rejects.toThrow(`Check question ${id} has no answer, but its check is finished`);
        expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, msg: 'Finished check has a question without an answer' });
      },
      3
    );
  });

  it('fails loudly when its type is not one of a check', async () => {
    const unknown = fc.stringMatching(/^[a-z-]{1,20}$/).filter(type => !(CHECK_TYPES as readonly string[]).includes(type));
    await forSome(
      fc.tuple(fc.nat(99), unknown),
      async ([place, type]) => {
        const { userId, id } = await finished(place);
        await db.update(checkQuestions).set({ type }).where(eq(checkQuestions.id, id));
        await expect(checkOverview(db, log, userId)).rejects.toThrow(`Check question ${id} has the unknown type "${type}"`);
        expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: id, type, msg: 'Check question has an unknown type' });
      },
      3
    );
  });
});

describe('the database', () => {
  const check = (userId: string, week = 0) => ({ userId, week, isLong: true });
  const answered = { choice: 0, isRight: true, timeTakenMs: 1, answeredAt: new Date() };
  async function row() {
    const [made] = await db.insert(checks).values(check(await newUser())).returning();
    return { checkId: made!.id, place: 1, type: 'analogy', level: 1, seed: 0, optionCount: 5, shownAt: new Date(), timesShown: 1, ...answered };
  }
  type Row = Awaited<ReturnType<typeof row>>;

  /** Each generated change to an answered question breaks this rule of the database. */
  async function refuses(changes: fc.Arbitrary<object>, constraint: string) {
    const whole: Row = await row();
    await forSome(changes, change => expect(db.insert(checkQuestions).values({ ...whole, ...change })).rejects.toMatchObject({ cause: { constraint } }), 20);
  }

  it('keeps a user to one open check, and to one a week', async () => {
    await forSome(fc.uniqueArray(fc.integer({ min: 0, max: 1000 }), { minLength: 2, maxLength: 2 }), async ([week, other]) => {
      const userId = await newUser();
      await db.insert(checks).values(check(userId, week!));
      await expect(db.insert(checks).values(check(userId, other!))).rejects.toMatchObject({ cause: { constraint: 'checks_one_open' } });
      await expect(db.insert(checks).values({ ...check(userId, week!), finishedAt: new Date() })).rejects.toMatchObject({ cause: { constraint: 'checks_one_a_week' } });
    });
  });

  it('keeps an answer whole', async () => {
    const parts = fc.subarray(Object.keys(answered), { minLength: 1, maxLength: 3 });
    await refuses(parts.map(missing => Object.fromEntries(missing.map(part => [part, null]))), 'check_questions_answer_whole');
  });

  it('refuses an answer to a question that was not shown', async () => {
    await refuses(fc.constantFrom({ shownAt: null }, { timesShown: 0 }, { shownAt: null, timesShown: 0 }), 'check_questions_shown');
  });

  it('refuses numbers out of range', async () => {
    const below = (max: number) => fc.integer({ min: -1_000_000, max });
    const changes = fc.oneof(
      fc.record({ place: below(0) }),
      fc.record({ level: below(0) }),
      fc.record({ seed: fc.oneof(below(-1), fc.integer({ min: MAX_SEED + 1, max: MAX_SEED * 2 })) }),
      fc.record({ optionCount: below(1) }),
      fc.record({ choice: fc.oneof(below(-1), fc.integer({ min: 5, max: 1_000_000 })) }),
      fc.record({ timeTakenMs: below(-1) })
    );
    await refuses(changes, 'check_questions_ranges');
  });

  it('forgets the checks of a deleted user, and leaves practice alone', async () => {
    const { userId } = await inCheck();
    const { id } = (await checksOf(userId))[0]!;
    expect(await db.$count(practiceQuestions, eq(practiceQuestions.userId, userId))).toBe(0);
    await db.delete(users).where(eq(users.id, userId));
    expect(await db.$count(checkQuestions, eq(checkQuestions.checkId, id))).toBe(0);
  });
});

describe('the log', () => {
  it('tells what was started, shown, answered and finished, and says the same for a right and a wrong answer', async () => {
    await forSome(
      fc.nat(3),
      async pick => {
        /** What is logged about a user who goes through a check. */
        const logged = async (isRight: boolean) => {
          const userId = await newUser();
          const own = appConnection();
          await startCheck(own.db, own.logs.logger, userId);
          await startCheck(own.db, own.logs.logger, userId);
          const { question } = (await currentCheckQuestion(own.db, own.logs.logger, userId))!;
          const { answer, options } = solved(await stored(question.id));
          const choice = isRight ? answer : (answer + 1 + (pick % (options.length - 1))) % options.length;
          for (let i = 0; i < 2; i++) await answerCheck(own.db, own.logs.logger, userId, question.id, choice);
          await answerRest(userId, () => true, 1);
          const last = (await currentCheckQuestion(own.db, own.logs.logger, userId))!.question.id;
          await answerCheck(own.db, own.logs.logger, userId, last, 0);
          await currentCheckQuestion(own.db, own.logs.logger, userId);
          await checkOverview(own.db, own.logs.logger, userId);
          await own.pool.end();
          const lines = own.logs.lines().filter(line => line.userId === userId);
          for (const line of lines) expect(line.level).toBe(20);
          expect(JSON.stringify(lines)).not.toMatch(/"(isRight|answer|prompt|options)"/);
          expect(lines.filter(line => line.questionId === question.id).map(line => line.choice)).toEqual([undefined, choice, choice]);
          return lines.map(line => ({ msg: line.msg, keys: Object.keys(line).sort() }));
        };
        const right = await logged(true);
        expect(await logged(false)).toEqual(right);
        expect(new Set(right.map(({ msg }) => msg))).toEqual(
          new Set(['Check started', 'Check is open already', 'Check question shown', 'Check question answered', 'Check answer sent again', 'Check finished', 'No check is open', 'Checks looked up', 'Checks scored'])
        );
      },
      2
    );
  });
});
