import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { practiceQuestions, trainingSessions, users, vocabularyCards } from '../db/schema.js';
import type { LessonName } from '../lessons/lessons.js';
import { answerQuestion, currentQuestion } from '../practice/practice.js';
import { type AreaName, AREAS, areaOf } from '../questions/areas.js';
import type { PracticeType } from '../questions/index.js';
import { checkTaker, type IsRight } from '../testing/checks.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { answerCard, currentCard } from '../vocabulary/reviews.js';
import { WORDS } from '../vocabulary/words.js';
import { currentPlan, mixedAnswers, mixedProgress, startSession, todayOf, vocabularyProgress } from './session.js';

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
    expect(parts.map(({ name, minutes }) => [name, minutes])).toEqual([['coaching', 15], ['mixed', 15], ['vocabulary', 5], ['experimental', 10]]);
    expect(parts.filter(({ isBuilt }) => isBuilt).map(({ name }) => name)).toEqual(['coaching', 'mixed', 'vocabulary']);
  });

  it('counts the time on the questions answered since the session started, in whole minutes', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    await practise(userId, 200);
    expect(await mixedProgress(db, log, userId)).toBeNull();
    await start(userId);
    await start(other);
    expect(await today(userId)).toMatchObject({ hasSession: true, isDone: false });
    expect(await mixedDone(userId)).toBe(0);
    await practise(userId, 100);
    await currentQuestion(db, log, userId);
    expect(await mixedDone(userId)).toBe(1);
    await practise(userId, 79);
    expect(await mixedDone(userId)).toBe(2);
    expect(await mixedProgress(db, log, userId)).toEqual({ done: 2, total: 15, unit: 'minutes' });
    await follow(userId, 'chain', 1);
    await db.update(practiceQuestions).set({ timeTakenMs: 120_000 }).where(sql`${practiceQuestions.userId} = ${userId} and ${practiceQuestions.lesson} = 'chain'`);
    expect(await mixedDone(userId)).toBe(2);
    expect(await mixedDone(other)).toBe(0);
  });

  it('counts at most five minutes for one question, since a longer one was left open', async () => {
    const userId = await newUser();
    await start(userId);
    await practise(userId, 299);
    expect(await mixedDone(userId)).toBe(4);
    await practise(userId, 3 * 60 * 60);
    expect(await mixedDone(userId)).toBe(9);
  });

  it('is done after the minutes of every part that there is', async () => {
    const userId = await newUser();
    await start(userId);
    for (let i = 0; i < 3; i++) {
      expect((await today(userId)).isDone).toBe(false);
      await practise(userId, i === 2 ? 299 : 300);
    }
    expect(await mixedDone(userId)).toBe(14);
    expect((await today(userId)).isDone).toBe(false);
    await practise(userId, 90);
    // Practice counts for the mixed problems alone.
    expect((await today(userId)).parts.map(({ done }) => done)).toEqual([0, 15, 0, 0]);
    await follow(userId, 'chain', 7);
    expect((await today(userId)).isDone).toBe(false);
    await follow(userId, 'chain', 1);
    expect((await today(userId)).isDone).toBe(false);
    expect((await today(userId)).parts.map(({ done }) => done)).toEqual([8, 15, 0, 0]);
    await review(userId, 290);
    expect(await vocabularyProgress(db, log, userId)).toEqual({ done: 4, total: 5, unit: 'minutes' });
    expect((await today(userId)).isDone).toBe(false);
    await review(userId, 70);
    expect(await today(userId)).toMatchObject({ hasSession: true, isDone: true });
    expect((await today(userId)).parts.map(({ done }) => done)).toEqual([8, 15, 5, 0]);
  });

  it('has no more vocabulary to do once every word waits for its review', async () => {
    const userId = await newUser();
    expect(await vocabularyProgress(db, log, userId)).toBeNull();
    await db.insert(vocabularyCards).values(WORDS.slice(1).map(({ word }) => ({ userId, word, direction: 'meaning', options: [word, '', '', ''], choice: 0, isRight: true, timeTakenMs: 0, answeredAt: sql`now()` })));
    await start(userId);
    expect(await vocabularyProgress(db, log, userId)).toEqual({ done: 0, total: 5, unit: 'minutes' });
    await review(userId, 1);
    expect(await vocabularyProgress(db, log, userId)).toEqual({ done: 5, total: 5, unit: 'minutes' });
  });

  it('coaches one lesson a day, and goes on with the one that is under way', async () => {
    const userId = await newUser();
    const first = { lesson: 'one-feature', done: 0, total: 8, unit: 'questions' };
    expect(await coachingOf(userId)).toEqual(first);
    await follow(userId, 'two-series', 3);
    expect(await coachingOf(userId)).toEqual({ ...first, lesson: 'two-series', done: 3 });
    await start(userId);
    await follow(userId, 'two-series', 4);
    expect(await coachingOf(userId)).toEqual({ ...first, lesson: 'two-series', done: 7 });
    await follow(userId, 'two-series', 1);
    expect(await coachingOf(userId)).toEqual({ ...first, done: 8 });
    // Another lesson on the same day does not undo that.
    await follow(userId, 'no', 2);
    expect(await coachingOf(userId)).toEqual({ ...first, lesson: 'no', done: 8 });
    await hoursPass(userId, 16);
    expect(await coachingOf(userId)).toEqual({ ...first, lesson: 'no', done: 2 });
    await start(userId);
    expect(await coachingOf(userId)).toEqual({ ...first, lesson: 'no', done: 2 });
  });

  it('starts a new session no sooner than 16 hours after the last one', async () => {
    const userId = await newUser();
    await Promise.all([1, 2, 3].map(() => start(userId)));
    await practise(userId, 120);
    await hoursPass(userId, 15);
    await start(userId);
    expect(await sessionsOf(userId)).toHaveLength(1);
    expect(await mixedDone(userId)).toBe(2);
    await hoursPass(userId, 1);
    expect(await today(userId)).toMatchObject({ hasSession: false });
    expect(await mixedDone(userId)).toBe(0);
    await start(userId);
    expect(await sessionsOf(userId)).toHaveLength(2);
    expect(await mixedDone(userId)).toBe(0);
  });

  it('needs a user to start for', async () => {
    const nobody = '00000000-0000-4000-8000-000000000000';
    await expect(start(nobody)).rejects.toThrow(`No user ${nobody}`);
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

/** The practice questions of a user in one area. */
const practicedIn = (userId: string, area: AreaName) => and(eq(practiceQuestions.userId, userId), inArray(practiceQuestions.type, [...AREAS[area].practice]));

describe('the plan', () => {
  it('moves time after the check of week 4, and practice follows it from then on', { timeout: 30_000 }, async () => {
    const userId = await newUser(false);
    // All the time so far went to one area. It was planned for that time, so it does not count against the new plan.
    for (let i = 0; i < 4; i++) await practise(userId, 60);
    await db.update(practiceQuestions).set({ answeredAt: sql`now() - interval '60 days'` }).where(eq(practiceQuestions.userId, userId));
    await db.update(practiceQuestions).set({ timeTakenMs: 300_000 }).where(practicedIn(userId, 'numbers'));
    await riseIn(userId, 'numbers', 4);
    const { plan, isFlat } = await today(userId);
    expect(plan).toEqual({ minutes: { patterns: 6, numbers: 12, spatial: 6, logic: 6 }, reviews: [{ week: 4, to: 'numbers', minutes: 4.5 }] });
    expect(isFlat).toBe(false);
    // One lesson from each area, and then numbers again, which has twice the time.
    for (const lesson of ['one-feature', 'same-step', 'mirror-image', 'chain'] as const) await follow(userId, lesson, 8);
    expect((await today(userId)).lesson).toBe('growing-step');
    const areas: string[] = [];
    for (let i = 0; i < 20; i++) areas.push(areaOf(await practise(userId, 60)));
    expect(areas.filter(area => area === 'numbers')).toHaveLength(8);
    expect(areas.filter(area => area === 'logic')).toHaveLength(4);

    // Practice under this plan does not count against the next one either.
    await db.update(practiceQuestions).set({ answeredAt: sql`now() - interval '10 days'` }).where(eq(practiceQuestions.userId, userId));
    await db.update(practiceQuestions).set({ timeTakenMs: 300_000 }).where(practicedIn(userId, 'logic'));
    for (let week = 5; week <= 8; week++) {
      await daysPass(userId, 7);
      await takeCheck(userId, riseOnlyIn('numbers'));
    }
    const { reviews } = (await today(userId)).plan;
    expect(reviews.map(({ week }) => week)).toEqual([4, 8]);
    const next = new Set<string>();
    for (let i = 0; i < 4; i++) next.add(areaOf(await practise(userId, 60)));
    expect(next).toEqual(new Set(['patterns', 'numbers', 'spatial', 'logic']));
  });

  it('counts the mixed problems up to the check as evidence, but not lessons, later answers or another user', { timeout: 60_000 }, async () => {
    const [userId, other] = [await newUser(false), await newUser(false)];
    /** Stores five weeks of answers, in which only one area gets better. */
    const store = (owner: string, lesson: LessonName | null, weeksAgo: number) =>
      db.insert(practiceQuestions).values(
        Array.from({ length: 5 }, (_, week) =>
          (['grid-puzzle', 'number-series', 'mental-rotation', 'syllogism'] as const).flatMap(type =>
            Array.from({ length: 20 }, (_, i) => {
              const level = 1 + (i % 10);
              const isRight = level <= (type === 'number-series' ? 2 + 2 * week : 2);
              const answeredAt = sql`now() - make_interval(hours => ${Math.round((weeksAgo - week) * 168)})`;
              return { userId: owner, type, lesson, step: 0, level, seed: i, optionCount: 6, shownAt: answeredAt, timesShown: 1, choice: 0, isRight, timeTakenMs: 1, answeredAt };
            })
          )
        ).flat()
      );
    // A lead that the checks alone leave open.
    const check = (week: number) => takeCheck(userId, (_, level, type) => level <= ([1, 2, 3, 4, 6, 8].includes(week) && areaOf(type as PracticeType) === 'numbers' ? 3 : 2));
    await check(0);
    for (let week = 1; week <= 4; week++) {
      await daysPass(userId, 7);
      await check(week);
    }
    const movedTo = async () => (await today(userId)).plan.reviews.map(({ to }) => to);
    expect(await movedTo()).toEqual([null]);
    await store(other, null, 4.1);
    await store(userId, 'same-step', 4.1);
    await store(userId, null, -0.1);
    expect(await movedTo()).toEqual([null]);
    await store(userId, null, 4.1);
    expect(await movedTo()).toEqual(['numbers']);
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
    expect(await movedTo()).toEqual([null, 'numbers']);
  });

  it('counts the options of questions asked before their number was stored', async () => {
    const userId = await newUser(false);
    for (let i = 0; i < 24; i++) await practise(userId, 60);
    const stored = await mixedAnswers(db, log, userId, new Date());
    expect(stored).toHaveLength(24);
    expect(new Set(stored.map(({ options }) => options)).size).toBeGreaterThan(2);
    await db.update(practiceQuestions).set({ optionCount: null }).where(eq(practiceQuestions.userId, userId));
    expect(new Set(await mixedAnswers(db, log, userId, new Date()))).toEqual(new Set(stored));
  });

  it('reads only the practice from before the time it is asked about', async () => {
    const userId = await newUser(false);
    for (let i = 0; i < 6; i++) await practise(userId, 60);
    const all = await mixedAnswers(db, log, userId, new Date());
    const times = all.map(({ answeredAt }) => answeredAt).sort((a, b) => a.getTime() - b.getTime());
    const until = new Date(times[3]!.getTime() - 1);
    const before = await mixedAnswers(db, log, userId, until);
    expect(new Set(before)).toEqual(new Set(all.filter(({ answeredAt }) => answeredAt <= until)));
    expect(before.length).toBeGreaterThan(0);
    expect(before.length).toBeLessThan(6);
    // Dates have milliseconds and the database has microseconds, so an answer later in the same millisecond still counts.
    await db.update(practiceQuestions).set({ answeredAt: sql`${until.toISOString()}::timestamptz + interval '400 microseconds'` }).where(eq(practiceQuestions.userId, userId));
    expect(await mixedAnswers(db, log, userId, until)).toHaveLength(6);
  });

  it('goes on counting practice when a later look moves no time', { timeout: 30_000 }, async () => {
    const userId = await newUser(false);
    await riseIn(userId, 'numbers', 4);
    for (let i = 0; i < 4; i++) await practise(userId, 60);
    // The plan stays the same, so the area with this much time behind it has to wait.
    await db.update(practiceQuestions).set({ timeTakenMs: 300_000 }).where(practicedIn(userId, 'logic'));
    for (let week = 5; week <= 8; week++) {
      await daysPass(userId, 7);
      await takeCheck(userId, () => true);
    }
    expect((await today(userId)).plan.reviews).toEqual([{ week: 4, to: 'numbers', minutes: 4.5 }, { week: 8, to: null, minutes: 0 }]);
    const areas: string[] = [];
    for (let i = 0; i < 8; i++) areas.push(areaOf(await practise(userId, 60)));
    expect(areas).not.toContain('logic');
  });

  it('says that the score stands still when it fell over the last six checks', { timeout: 60_000 }, async () => {
    const userId = await newUser(false);
    for (let week = 0; week < 12; week++) {
      expect((await today(userId)).isFlat).toBe(false);
      await takeCheck(userId, (_, level) => level <= (week < 6 ? 7 : 3));
      if (week < 11) await daysPass(userId, 7);
    }
    expect((await today(userId)).isFlat).toBe(true);
  });
});
