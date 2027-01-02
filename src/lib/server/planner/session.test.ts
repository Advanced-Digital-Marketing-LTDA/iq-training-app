import { and, eq, inArray, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { checkOverview, checkToTake } from '../checks/checks.js';
import { experimentalOrders, nBackRounds, practiceQuestions, relationalQuestions, trainingSessions, users, vocabularyCards } from '../db/schema.js';
import { nBackRound } from '../experimental/n-back.js';
import { answerRelational, openRelational } from '../experimental/questions.js';
import { relationalQuestion } from '../experimental/relational.js';
import type { Exercise } from '../experimental/rotation.js';
import { finishRound, openRound } from '../experimental/rounds.js';
import { LESSON_NAMES, LESSONS, type LessonName } from '../lessons/lessons.js';
import { FIRST_STEP, levelAt, stepAfter } from '../practice/difficulty.js';
import { answerQuestion, currentQuestion } from '../practice/practice.js';
import { AREA_NAMES, type AreaName, AREAS, areaOf } from '../questions/areas.js';
import { PRACTICE_TYPES, type PracticeType } from '../questions/index.js';
import { forSome } from '../testing/arbitraries.js';
import { checkTaker, type IsRight } from '../testing/checks.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { answerCard, currentCard } from '../vocabulary/reviews.js';
import { WORDS } from '../vocabulary/words.js';
import { moveTime, MOST_COUNTED, PRACTICE_MINUTES } from './time.js';
import { currentExercise, currentPlan, experimentalProgress, mixedAnswers, mixedProgress, startSession, todayOf, vocabularyProgress } from './session.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
const { startOnly, takeCheck, daysPass } = checkTaker(db, log);
afterAll(() => pool.end());

const EVEN = { patterns: 7.5, numbers: 7.5, spatial: 7.5, logic: 7.5 };

async function newUser(isReady = true): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  if (isReady) await takeCheck(user!.id);
  return user!.id;
}

const today = (userId: string) => todayOf(db, log, userId);
const start = (userId: string) => startSession(db, log, userId);
const sessionsOf = (userId: string) => db.select().from(trainingSessions).where(eq(trainingSessions.userId, userId));
const mixedDone = async (userId: string) => (await today(userId)).parts.find(({ name }) => name === 'mixed')!.done;

/** Answers a practice question that was on the screen for this long. */
async function practise(userId: string, seconds: number): Promise<PracticeType> {
  const { id, type } = await currentQuestion(db, log, userId);
  await answerQuestion(db, log, userId, id, 0);
  await db.update(practiceQuestions).set({ timeTakenMs: seconds * 1000 }).where(eq(practiceQuestions.id, id));
  return type;
}

/** Answers this many questions of a lesson. */
async function follow(userId: string, lesson: LessonName, count: number) {
  for (let i = 0; i < count; i++) await answerQuestion(db, log, userId, (await currentQuestion(db, log, userId, lesson)).id, 0, lesson);
}

/** Answers a vocabulary card that was on the screen for this long, as "I don't know". */
async function review(userId: string, seconds: number) {
  const { card } = await currentCard(db, log, userId);
  await answerCard(db, log, userId, card!.id, 4);
  await db.update(vocabularyCards).set({ timeTakenMs: seconds * 1000 }).where(eq(vocabularyCards.id, card!.id));
}

/** Does the exercise of the session once, or another one, as if it took this long. */
async function exercise(userId: string, seconds: number, other?: Exercise) {
  const name = other ?? sessionExercise(await sessionsOf(userId));
  const timeTakenMs = seconds * 1000;
  if (name === 'n-back') {
    const { id, seed } = await openRound(db, log, userId);
    await finishRound(db, log, userId, id, seed, { place: [], letter: [] });
    await db.update(nBackRounds).set({ timeTakenMs }).where(eq(nBackRounds.id, id));
  } else {
    const { id } = await openRelational(db, log, userId);
    await answerRelational(db, log, userId, id, 0);
    await db.update(relationalQuestions).set({ timeTakenMs }).where(eq(relationalQuestions.id, id));
  }
}

const sessionExercise = (sessions: { exercise: Exercise | null }[]) => sessions.at(-1)!.exercise;
const OTHER = { 'n-back': 'relational', relational: 'n-back' } as const;

const coachingOf = async (userId: string) => {
  const { lesson, parts } = await today(userId);
  const { done, total, unit } = parts.find(({ name }) => name === 'coaching')!;
  return { lesson, done, total, unit };
};

const hoursPass = async (userId: string, hours: number) => {
  const ago = sql`make_interval(hours => ${hours})`;
  await db.update(trainingSessions).set({ startedAt: sql`${trainingSessions.startedAt} - ${ago}` }).where(eq(trainingSessions.userId, userId));
  await db.update(practiceQuestions).set({ answeredAt: sql`${practiceQuestions.answeredAt} - ${ago}` }).where(eq(practiceQuestions.userId, userId));
};

const anyArea = fc.constantFrom(...AREA_NAMES);
const anyLesson = fc.constantFrom(...LESSON_NAMES);
const anyExercise = fc.constantFrom<Exercise>('n-back', 'relational');
/** Seconds that a question was on the screen, also longer than one counts for. */
const anySeconds = fc.oneof(fc.integer({ min: 1, max: 299 }), fc.integer({ min: 300, max: 10_000 }));
const counted = (seconds: number) => Math.min(seconds, MOST_COUNTED / 1000);
const wholeMinutes = (seconds: number[], most: number) => Math.min(most, Math.floor(seconds.reduce((sum, each) => sum + counted(each), 0) / 60));

const riseOnlyIn = (area: string): IsRight => (_, __, type) => areaOf(type as PracticeType) === area;

/** Takes the checks of these weeks after the first one, in which only one area gets better. */
async function riseIn(userId: string, area: string, weeks: number) {
  const isRight = riseOnlyIn(area);
  for (let week = 0; week <= weeks; week++) {
    await takeCheck(userId, week === 0 ? () => false : isRight);
    if (week < weeks) await daysPass(userId, 7);
  }
}

describe('today', () => {
  it('waits for the first check to be finished', async () => {
    const userId = await newUser(false);
    expect(await today(userId)).toMatchObject({ isReady: false, hasSession: false, isDone: false, plan: { minutes: EVEN, reviews: [] } });
    await expect(start(userId)).rejects.toMatchObject({ reason: 'no-first-check' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, reason: 'no-first-check', msg: 'Session request refused' });
    // Starting the check is not enough.
    await startOnly(userId);
    expect(await today(userId)).toMatchObject({ isReady: false });
    await expect(start(userId)).rejects.toMatchObject({ reason: 'no-first-check' });
    expect(await sessionsOf(userId)).toHaveLength(0);
    await takeCheck(userId);
    expect(await today(userId)).toMatchObject({ isReady: true, hasSession: false });
  });

  it('is 45 minutes in four parts', async () => {
    const { parts } = await today(await newUser());
    expect(new Set(parts.map(({ name }) => name)).size).toBe(4);
    expect(parts.reduce((sum, { minutes }) => sum + minutes, 0)).toBe(45);
  });

  it('counts for each part what was done in it since the session started, up to its length, and is done when all are', async () => {
    const times = fc.array(anySeconds, { maxLength: 3 });
    const done = fc.record({ before: anySeconds, mixed: times, questions: fc.integer({ min: 0, max: 8 }), lesson: anyLesson, vocabulary: times, experimental: times, isFinished: fc.boolean() });
    await forSome(
      done,
      async ({ before, mixed, questions, lesson, vocabulary, experimental, isFinished }) => {
        const [userId, other] = [await newUser(), await newUser()];
        await practise(userId, before);
        expect(await mixedProgress(db, log, userId)).toBeNull();
        await start(userId);
        await start(other);
        const mixedTimes = isFinished ? [...mixed, 300, 300, 300] : mixed;
        const followed = isFinished ? 8 : questions;
        const vocabularyTimes = isFinished ? [...vocabulary, 300] : vocabulary;
        const exerciseTimes = isFinished ? [...experimental, 300, 300] : experimental;
        for (const seconds of mixedTimes) await practise(userId, seconds);
        await follow(userId, lesson, followed);
        // A lesson's questions are no mixed problems, however long they take.
        await db.update(practiceQuestions).set({ timeTakenMs: MOST_COUNTED }).where(sql`${practiceQuestions.userId} = ${userId} and ${practiceQuestions.lesson} is not null`);
        for (const seconds of vocabularyTimes) await review(userId, seconds);
        for (const seconds of exerciseTimes) await exercise(userId, seconds);
        // A question that is only on the screen counts for nothing.
        await currentQuestion(db, log, userId);

        const { parts, isDone, hasSession } = await today(userId);
        const expected = [followed, wholeMinutes(mixedTimes, 15), wholeMinutes(vocabularyTimes, 5), wholeMinutes(exerciseTimes, 10)];
        expect(parts.map(part => part.done)).toEqual(expected);
        expect(hasSession).toBe(true);
        expect(isDone).toBe(parts.every(part => part.done >= part.total));
        if (isFinished) expect(isDone).toBe(true);
        expect(await mixedProgress(db, log, userId)).toEqual({ done: expected[1], total: 15, unit: 'minutes' });
        expect(await mixedDone(other)).toBe(0);
      },
      6
    );
  }, 60_000);

  it('is not done while any one part is short', async () => {
    await forSome(
      anyLesson,
      async lesson => {
        for (const short of [0, 1, 2, 3]) {
          const userId = await newUser();
          await start(userId);
          const parts = [
            async () => {
              for (let i = 0; i < 3; i++) await practise(userId, 300);
            },
            () => follow(userId, lesson, 8),
            () => review(userId, 300),
            async () => {
              for (let i = 0; i < 2; i++) await exercise(userId, 300);
            }
          ];
          for (const [i, complete] of parts.entries()) if (i !== short) await complete();
          expect((await today(userId)).isDone).toBe(false);
          await parts[short]!();
          expect((await today(userId)).isDone).toBe(true);
        }
      },
      1
    );
  }, 60_000);

  it('has no more vocabulary to do once every word waits for its review', async () => {
    await forSome(fc.integer({ min: 1, max: 59 }), async seconds => {
      const userId = await newUser();
      expect(await vocabularyProgress(db, log, userId)).toBeNull();
      await db.insert(vocabularyCards).values(WORDS.slice(1).map(({ word }) => ({ userId, word, direction: 'meaning', options: [word, '', '', ''], choice: 0, isRight: true, timeTakenMs: 0, answeredAt: sql`now()` })));
      await start(userId);
      expect(await vocabularyProgress(db, log, userId)).toEqual({ done: 0, total: 5, unit: 'minutes' });
      await review(userId, seconds);
      expect(await vocabularyProgress(db, log, userId)).toEqual({ done: 5, total: 5, unit: 'minutes' });
    }, 2);
  });

  it('coaches one lesson a day, and goes on with the one that is under way', async () => {
    const two = fc.uniqueArray(anyLesson, { minLength: 2, maxLength: 2 });
    await forSome(fc.tuple(two, fc.integer({ min: 1, max: 7 }), fc.integer({ min: 1, max: 7 }), fc.integer({ min: 16, max: 200 })), async ([[one, other], some, few, hours]) => {
      const userId = await newUser();
      const first = await coachingOf(userId);
      expect(first).toMatchObject({ done: 0, total: 8, unit: 'questions' });
      await follow(userId, one!, some);
      expect(await coachingOf(userId)).toEqual({ ...first, lesson: one, done: some });
      await start(userId);
      await follow(userId, one!, 8 - some);
      expect(await coachingOf(userId)).toMatchObject({ done: 8 });
      // Another lesson on the same day does not undo that.
      await follow(userId, other!, few);
      expect(await coachingOf(userId)).toMatchObject({ lesson: other, done: 8 });
      await hoursPass(userId, hours);
      expect(await coachingOf(userId)).toMatchObject({ lesson: other, done: few });
      await start(userId);
      expect(await coachingOf(userId)).toMatchObject({ lesson: other, done: few });
    });
  }, 60_000);

  it('starts a new session no sooner than 16 hours after the last one', async () => {
    await forSome(fc.tuple(fc.integer({ min: 2, max: 4 }), fc.integer({ min: 0, max: 15 }), fc.integer({ min: 60, max: 299 })), async ([requests, early, seconds]) => {
      const userId = await newUser();
      await Promise.all(Array.from({ length: requests }, () => start(userId)));
      await practise(userId, seconds);
      await hoursPass(userId, early);
      await start(userId);
      expect(await sessionsOf(userId)).toHaveLength(1);
      expect(await mixedDone(userId)).toBe(Math.floor(seconds / 60));
      // Still the same session after 15 hours.
      await hoursPass(userId, 15 - early);
      await start(userId);
      expect(await sessionsOf(userId)).toHaveLength(1);
      await hoursPass(userId, 1);
      expect(await today(userId)).toMatchObject({ hasSession: false });
      expect(await mixedDone(userId)).toBe(0);
      await start(userId);
      expect(await sessionsOf(userId)).toHaveLength(2);
      expect(await mixedDone(userId)).toBe(0);
    });
  });

  it('needs a user to start for', async () => {
    await forSome(fc.uuid({ version: 4 }), nobody => expect(start(nobody)).rejects.toThrow(`No user ${nobody}`));
  });

  it('waits to start while another request of the same user goes on', async () => {
    const userId = await newUser();
    const { waiting } = await db.transaction(async tx => {
      await tx.select().from(users).where(eq(users.id, userId)).for('update');
      const waiting = start(userId);
      await untilWaiting(tx, '%from "users"%for update%');
      expect(await tx.$count(trainingSessions, eq(trainingSessions.userId, userId))).toBe(0);
      return { waiting };
    });
    await waiting;
    expect(await sessionsOf(userId)).toHaveLength(1);
  });
});

describe('the experimental exercise', () => {
  it('is recorded with every session, and changes every two weeks from the first check on', async () => {
    const gaps = fc.array(fc.integer({ min: 1, max: 16 }), { minLength: 3, maxLength: 5 });
    await forSome(
      gaps,
      async days => {
        const userId = await newUser(false);
        /** Goes on by these days, takes the check of the week when there is one, and starts a session. */
        const goOn = async (passed: number) => {
          await daysPass(userId, passed);
          await hoursPass(userId, passed * 24);
          if (await checkToTake(db, log, userId)) await takeCheck(userId);
          await start(userId);
          await start(userId);
        };
        // Days counted from the first session, always with the last day of two weeks and the first of the next.
        const since = [...new Set([0, 13, 14, ...days.map((_, i) => days.slice(0, i + 1).reduce((sum, gap) => sum + gap, 0))])].toSorted((a, b) => a - b);
        for (const [i, day] of since.entries()) await goOn(day - (since[i - 1] ?? 0));
        const recorded = (await sessionsOf(userId)).toSorted((a, b) => a.id - b.id).map(({ exercise }) => exercise);
        // Every second user begins with the other one. Who is first depends on the other tests.
        const [order] = await db.select().from(experimentalOrders).where(eq(experimentalOrders.userId, userId));
        const pair = order!.place % 2 === 1 ? ['n-back', 'relational'] : ['relational', 'n-back'];
        expect(recorded).toEqual(since.map(day => pair[Math.floor(day / 14) % 2]));
      },
      4
    );
  }, 60_000);

  it('keeps the place of a user in the order', async () => {
    const userId = await newUser();
    await start(userId);
    const [order] = await db.select().from(experimentalOrders).where(eq(experimentalOrders.userId, userId));
    await hoursPass(userId, 16);
    await start(userId);
    expect(await db.select().from(experimentalOrders).where(eq(experimentalOrders.userId, userId))).toEqual([order]);
  });

  it('stays the same for the whole session, and is none without one', async () => {
    await forSome(fc.tuple(fc.integer({ min: 1, max: 40 }), fc.integer({ min: 16, max: 200 })), async ([days, hours]) => {
      const userId = await newUser();
      await daysPass(userId, days);
      expect(await currentExercise(db, log, userId)).toBeNull();
      expect(await experimentalProgress(db, log, userId)).toBeNull();
      expect((await today(userId)).exercise).toBeNull();
      await start(userId);
      const [session] = await sessionsOf(userId);
      await daysPass(userId, 1);
      expect(await currentExercise(db, log, userId)).toBe(session!.exercise);
      expect((await today(userId)).exercise).toBe(session!.exercise);
      await hoursPass(userId, hours);
      expect(await currentExercise(db, log, userId)).toBeNull();
    });
  });

  it('counts only its own time since the session started, for each of the two', async () => {
    await forSome(
      fc.tuple(anyExercise, anySeconds, anySeconds, anySeconds),
      async ([own, before, otherTime, ownTime]) => {
        const userId = await newUser();
        await exercise(userId, before, 'n-back');
        await exercise(userId, before, 'relational');
        // The start of a session is read in whole milliseconds, which these could share with it.
        for (const table of [nBackRounds, relationalQuestions]) await db.update(table).set({ answeredAt: sql`${table.answeredAt} - interval '1 second'` }).where(eq(table.userId, userId));
        await db.insert(trainingSessions).values({ userId, exercise: own });
        await exercise(userId, otherTime, OTHER[own]);
        expect(await experimentalProgress(db, log, userId)).toEqual({ done: 0, total: 10, unit: 'minutes' });
        await exercise(userId, ownTime);
        const done = wholeMinutes([ownTime], 10);
        expect(await experimentalProgress(db, log, userId)).toEqual({ done, total: 10, unit: 'minutes' });
        expect((await today(userId)).parts.at(-1)).toMatchObject({ name: 'experimental', done, total: 10 });
      },
      6
    );
  });

  it('is not a part of a session that started before there was one', async () => {
    const userId = await newUser();
    await db.insert(trainingSessions).values({ userId });
    expect((await today(userId)).parts.map(({ name }) => name)).toEqual(['coaching', 'mixed', 'vocabulary']);
    expect(await experimentalProgress(db, log, userId)).toBeNull();
    expect(await currentExercise(db, log, userId)).toBeNull();
  });

  it('is one of the two in the database as well', async () => {
    const userId = await newUser();
    await forSome(fc.string({ maxLength: 20 }).filter(name => !name.includes('\u0000') && name !== 'n-back' && name !== 'relational'), name =>
      expect(db.insert(trainingSessions).values({ userId, exercise: name as Exercise })).rejects.toMatchObject({ cause: { constraint: 'training_sessions_exercise' } })
    );
  });

  it('changes neither the score nor the plan nor the difficulty of practice, whether it goes well or not', async () => {
    await forSome(
      fc.tuple(fc.boolean(), fc.integer({ min: 4, max: 30 }), fc.integer({ min: 1, max: 4 })),
      async ([isGood, step, rounds]) => {
        const userId = await newUser();
        await start(userId);
        // Every type of practice has moved from where it starts.
        await db.insert(practiceQuestions).values(PRACTICE_TYPES.map(type => ({ userId, type, step, level: levelAt(step), seed: 0, choice: 0, isRight: true, timeTakenMs: 1000, answeredAt: sql`now()` })));
        const state = async () => {
          const { plan, isFlat, lesson, parts } = await today(userId);
          return { trend: (await checkOverview(db, log, userId)).trend, plan, isFlat, lesson, parts: parts.slice(0, 3) };
        };
        const before = await state();
        for (let i = 0; i < rounds; i++) {
          const round = await openRound(db, log, userId);
          const { matches } = nBackRound(log, round.level, round.seed);
          const inOrder = (trials: readonly number[]) => (isGood ? [...trials].sort((a, b) => a - b) : []);
          await finishRound(db, log, userId, round.id, round.seed, { place: inOrder(matches.place), letter: inOrder(matches.letter) });
          const { id } = await openRelational(db, log, userId);
          const [row] = await db.select().from(relationalQuestions).where(eq(relationalQuestions.id, id));
          const { answer } = relationalQuestion(log, row!.level, row!.seed);
          await answerRelational(db, log, userId, id, isGood ? answer : (answer + 1) % 3);
        }
        expect(await state()).toEqual(before);
        const { id } = await currentQuestion(db, log, userId);
        const [next] = await db.select().from(practiceQuestions).where(eq(practiceQuestions.id, id));
        expect(next!.step).toBe(stepAfter(step, true));
      },
      4
    );
  });
});

/** The practice questions of a user in one area. */
const practicedIn = (userId: string, area: AreaName) => and(eq(practiceQuestions.userId, userId), inArray(practiceQuestions.type, [...AREAS[area].practice]));

describe('the plan', () => {
  it('moves time after the check of week 4 to the area that rose, and practice follows it from then on', { timeout: 60_000 }, async () => {
    const two = fc.uniqueArray(anyArea, { minLength: 2, maxLength: 2 });
    await forSome(
      two,
      async ([risen, slow]) => {
        const userId = await newUser(false);
        // All the time so far went to the area that rises. It was planned for that time, so it does not count against the new plan.
        for (let i = 0; i < 4; i++) await practise(userId, 60);
        await db.update(practiceQuestions).set({ answeredAt: sql`now() - interval '60 days'` }).where(eq(practiceQuestions.userId, userId));
        await db.update(practiceQuestions).set({ timeTakenMs: MOST_COUNTED }).where(practicedIn(userId, risen!));
        await riseIn(userId, risen!, 4);
        const { plan, isFlat } = await today(userId);
        const moved = moveTime(EVEN, risen!);
        expect(plan).toEqual({ minutes: moved, reviews: [{ week: 4, to: risen, minutes: moved[risen!] - EVEN[risen!] }] });
        expect(isFlat).toBe(false);
        // One lesson from each area, and then the area that rose again, which has twice the time of the others.
        const lessonsOf = (area: AreaName) => LESSON_NAMES.filter(name => LESSONS[name].area === area);
        for (const area of AREA_NAMES) await follow(userId, lessonsOf(area)[0]!, 8);
        expect((await today(userId)).lesson).toBe(lessonsOf(risen!)[1]);
        const areas: AreaName[] = [];
        for (let i = 0; i < 20; i++) areas.push(areaOf(await practise(userId, 60)));
        for (const area of AREA_NAMES) expect(areas.filter(each => each === area)).toHaveLength((20 * moved[area]) / PRACTICE_MINUTES);

        // Practice under this plan does not count against the next one either.
        await db.update(practiceQuestions).set({ answeredAt: sql`now() - interval '10 days'` }).where(eq(practiceQuestions.userId, userId));
        await db.update(practiceQuestions).set({ timeTakenMs: MOST_COUNTED }).where(practicedIn(userId, slow!));
        for (let week = 5; week <= 8; week++) {
          await daysPass(userId, 7);
          await takeCheck(userId, riseOnlyIn(risen!));
        }
        const { reviews } = (await today(userId)).plan;
        expect(reviews.map(({ week }) => week)).toEqual([4, 8]);
        const next = new Set<AreaName>();
        for (let i = 0; i < 4; i++) next.add(areaOf(await practise(userId, 60)));
        expect(next).toEqual(new Set(AREA_NAMES));
      },
      2
    );
  });

  it('counts the mixed problems up to the check as evidence, but not lessons, later answers or another user', { timeout: 60_000 }, async () => {
    await forSome(
      fc.tuple(anyArea, anyLesson),
      async ([risen, followed]) => {
        const [userId, other] = [await newUser(false), await newUser(false)];
        /** Stores five weeks of answers, in which only one area gets better. */
        const store = (owner: string, lesson: LessonName | null, weeksAgo: number) =>
          db.insert(practiceQuestions).values(
            Array.from({ length: 5 }, (_, week) =>
              AREA_NAMES.map(area => AREAS[area].practice[0]).flatMap(type =>
                Array.from({ length: 20 }, (_, i) => {
                  const level = 1 + (i % 10);
                  const isRight = level <= (areaOf(type) === risen ? 2 + 2 * week : 2);
                  const answeredAt = sql`now() - make_interval(hours => ${Math.round((weeksAgo - week) * 168)})`;
                  return { userId: owner, type, lesson, step: 0, level, seed: i, optionCount: 6, shownAt: answeredAt, timesShown: 1, choice: 0, isRight, timeTakenMs: 1, answeredAt };
                })
              )
            ).flat()
          );
        // A lead that the checks alone leave open.
        const check = (week: number) => takeCheck(userId, (_, level, type) => level <= ([1, 2, 3, 4, 6, 8].includes(week) && areaOf(type as PracticeType) === risen ? 3 : 2));
        await check(0);
        for (let week = 1; week <= 4; week++) {
          await daysPass(userId, 7);
          await check(week);
        }
        const movedTo = async () => (await today(userId)).plan.reviews.map(({ to }) => to);
        expect(await movedTo()).toEqual([null]);
        await store(other, null, 4.1);
        await store(userId, followed, 4.1);
        await store(userId, null, -0.1);
        expect(await movedTo()).toEqual([null]);
        await store(userId, null, 4.1);
        expect(await movedTo()).toEqual([risen]);
        // The questions that come next follow the same plan.
        expect((await currentPlan(db, log, userId)).minutes).toEqual((await today(userId)).plan.minutes);

        // The look in week 8 counts what came after the one in week 4.
        await db.delete(practiceQuestions).where(eq(practiceQuestions.userId, userId));
        for (let week = 5; week <= 8; week++) {
          await daysPass(userId, 7);
          await check(week);
        }
        expect(await movedTo()).toEqual([null, null]);
        await store(userId, null, 4.1);
        expect(await movedTo()).toEqual([null, risen]);
      },
      2
    );
  });

  it('counts the options of questions asked before their number was stored', async () => {
    await forSome(
      fc.integer({ min: 12, max: 30 }),
      async count => {
        const userId = await newUser(false);
        for (let i = 0; i < count; i++) await practise(userId, 60);
        const stored = await mixedAnswers(db, log, userId, new Date());
        expect(stored).toHaveLength(count);
        // The types have different numbers of options.
        expect(new Set(stored.map(({ options }) => options)).size).toBeGreaterThan(1);
        await db.update(practiceQuestions).set({ optionCount: null }).where(eq(practiceQuestions.userId, userId));
        expect(new Set(await mixedAnswers(db, log, userId, new Date()))).toEqual(new Set(stored));
      },
      3
    );
  });

  it('reads only the practice from before the time it is asked about', async () => {
    await forSome(
      fc.tuple(fc.integer({ min: 3, max: 8 }), fc.nat(100), fc.integer({ min: 1, max: 999 })),
      async ([count, pick, microseconds]) => {
        const userId = await newUser(false);
        for (let i = 0; i < count; i++) await practise(userId, 60);
        const all = await mixedAnswers(db, log, userId, new Date());
        const times = all.map(({ answeredAt }) => answeredAt).sort((a, b) => a.getTime() - b.getTime());
        const until = new Date(times[1 + (pick % (count - 1))]!.getTime() - 1);
        const before = await mixedAnswers(db, log, userId, until);
        expect(new Set(before)).toEqual(new Set(all.filter(({ answeredAt }) => answeredAt <= until)));
        expect(before.length).toBeLessThan(count);
        // Dates have milliseconds and the database has microseconds, so an answer later in the same millisecond still counts.
        await db.update(practiceQuestions).set({ answeredAt: sql`${until.toISOString()}::timestamptz + make_interval(secs => ${microseconds / 1_000_000})` }).where(eq(practiceQuestions.userId, userId));
        expect(await mixedAnswers(db, log, userId, until)).toHaveLength(count);
      }
    );
  });

  it('goes on counting practice when a later look moves no time', { timeout: 60_000 }, async () => {
    await forSome(
      fc.uniqueArray(anyArea, { minLength: 2, maxLength: 2 }),
      async ([risen, slow]) => {
        const userId = await newUser(false);
        await riseIn(userId, risen!, 4);
        for (let i = 0; i < 4; i++) await practise(userId, 60);
        // The plan stays the same, so the area with this much time behind it has to wait.
        await db.update(practiceQuestions).set({ timeTakenMs: MOST_COUNTED }).where(practicedIn(userId, slow!));
        for (let week = 5; week <= 8; week++) {
          await daysPass(userId, 7);
          await takeCheck(userId, () => true);
        }
        const [first, second] = (await today(userId)).plan.reviews;
        expect([first, second]).toMatchObject([{ week: 4, to: risen }, { week: 8, to: null, minutes: 0 }]);
        const areas: AreaName[] = [];
        for (let i = 0; i < 8; i++) areas.push(areaOf(await practise(userId, 60)));
        expect(areas).not.toContain(slow);
      },
      2
    );
  });

  it('says that the score stands still when it fell over the last six checks', { timeout: 60_000 }, async () => {
    await forSome(
      fc.tuple(fc.integer({ min: 6, max: 9 }), fc.integer({ min: 2, max: 4 })),
      async ([high, low]) => {
        const userId = await newUser(false);
        for (let week = 0; week < 12; week++) {
          expect((await today(userId)).isFlat).toBe(false);
          await takeCheck(userId, (_, level) => level <= (week < 6 ? high : low));
          if (week < 11) await daysPass(userId, 7);
        }
        expect((await today(userId)).isFlat).toBe(true);
      },
      1
    );
  });
});
