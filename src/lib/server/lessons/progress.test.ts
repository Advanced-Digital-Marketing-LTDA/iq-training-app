import * as fc from 'fast-check';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { practiceQuestions, users } from '../db/schema.js';
import { FIRST_STEP, levelAt, stepAfter } from '../practice/difficulty.js';
import { answerQuestion, currentQuestion } from '../practice/practice.js';
import { AREA_NAMES, type AreaName } from '../questions/areas.js';
import { appConnection } from '../testing/database.js';
import { practiceQuestion } from '../testing/questions.js';
import { fits, LESSON_NAMES, LESSONS, type LessonName } from './lessons.js';
import { lessonStates, type LessonStates, nextLesson, roundOf } from './progress.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

const EVEN = { patterns: 7.5, numbers: 7.5, spatial: 7.5, logic: 7.5 };
const untouched = () => Object.fromEntries(LESSON_NAMES.map(name => [name, { answered: 0, finishedAt: [], lastRight: 0, lastId: 0 }])) as unknown as LessonStates;

/** Finishes the next lesson over and over, and gives the names in order. */
function follow(count: number, minutes: Record<AreaName, number>, rightIn: (name: LessonName) => number = () => 8): LessonName[] {
  const states = untouched();
  return Array.from({ length: count }, () => {
    const name = nextLesson(states, minutes);
    states[name] = { answered: states[name].answered + 8, finishedAt: [...states[name].finishedAt, new Date()], lastRight: rightIn(name), lastId: 1 };
    return name;
  });
}
const areasIn = (names: LessonName[]) => names.map(name => LESSONS[name].area);

describe('the next lesson', () => {
  it('goes through all four areas in turn, in the order the lessons have within each', () => {
    const names = follow(LESSON_NAMES.length, EVEN);
    expect(new Set(names)).toEqual(new Set(LESSON_NAMES));
    for (let i = 0; i < 16; i += 4) expect(new Set(areasIn(names.slice(i, i + 4)))).toEqual(new Set(AREA_NAMES));
    for (const area of AREA_NAMES) expect(names.filter(name => LESSONS[name].area === area)).toEqual(LESSON_NAMES.filter(name => LESSONS[name].area === area));
  });

  it('comes more often from an area with more minutes, and every lesson still comes once before any comes again', async () => {
    expect(areasIn(follow(8, { ...EVEN, numbers: 16, logic: 5 })).filter(area => area === 'numbers').length).toBeGreaterThan(2);
    const minutes = fc.integer({ min: 1, max: 30 });
    await fc.assert(
      fc.property(fc.record({ patterns: minutes, numbers: minutes, spatial: minutes, logic: minutes }), shares => {
        expect(new Set(follow(LESSON_NAMES.length, shares))).toEqual(new Set(LESSON_NAMES));
      })
    );
  });

  it('starts over with the lesson that had the fewest right answers, once all are finished', () => {
    const rightIn = (name: LessonName) => (name === 'no' ? 2 : name === 'corner-fold' ? 5 : 8);
    expect(follow(LESSON_NAMES.length + 2, EVEN, rightIn).slice(LESSON_NAMES.length)).toEqual(['no', 'corner-fold']);
    expect(new Set(follow(2 * LESSON_NAMES.length, EVEN, rightIn).slice(LESSON_NAMES.length))).toEqual(new Set(LESSON_NAMES));
  });

  it('is the one that is under way, and the latest of these when there are several', () => {
    const states = untouched();
    states.some = { answered: 3, finishedAt: [], lastRight: 0, lastId: 10 };
    expect(nextLesson(states, EVEN)).toBe('some');
    states['two-series'] = { answered: 9, finishedAt: [new Date()], lastRight: 8, lastId: 12 };
    expect(nextLesson(states, EVEN)).toBe('two-series');
    states.some.lastId = 13;
    expect(nextLesson(states, EVEN)).toBe('some');
  });
});

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

const storedRow = async (id: number) => (await db.select().from(practiceQuestions).where(eq(practiceQuestions.id, id)))[0]!;

/** Answers questions of a lesson, or mixed ones without a lesson, right or wrong. */
async function answer(userId: string, lesson: LessonName | null, ...results: boolean[]) {
  const rows = [];
  for (const isRight of results) {
    const { id } = await currentQuestion(db, log, userId, lesson);
    const { type, level, seed } = await storedRow(id);
    const question = practiceQuestion(type, level, seed);
    await answerQuestion(db, log, userId, id, isRight ? question.answer : (question.answer + 1) % question.options.length, lesson);
    // Equal times, so that every area gets its turn among the mixed problems.
    const [row] = await db.update(practiceQuestions).set({ timeTakenMs: 1000 }).where(eq(practiceQuestions.id, id)).returning();
    rows.push(row!);
  }
  return rows;
}

const [R, W] = [true, false];

describe('the questions of a lesson', () => {
  it('use its rule, begin with the easiest and go on at the level of the mixed problems', async () => {
    const userId = await newUser();
    for (const { type, level, step, lesson, seed } of await answer(userId, 'mirror-image', R, R, R, R, R, R, R, R, R)) {
      expect(fits('mirror-image', practiceQuestion(type, level, seed))).toBe(true);
      expect({ step, lesson }).toEqual({ step: FIRST_STEP, lesson: 'mirror-image' });
    }
    const levels = (await db.select().from(practiceQuestions).where(eq(practiceQuestions.userId, userId)).orderBy(practiceQuestions.id)).map(({ level }) => level);
    const usual = levelAt(FIRST_STEP);
    expect(levels).toEqual([1, ...Array<number>(7).fill(usual), 1]);
  });

  it('follow the user to another level', async () => {
    const userId = await newUser();
    // Only right answers take every type up, so each lesson question starts from a higher step than a new user has.
    await answer(userId, null, ...Array<boolean>(48).fill(R));
    const [, ...rows] = await answer(userId, 'mirror-image', R, W, W);
    const mixed = await db.select().from(practiceQuestions).where(and(eq(practiceQuestions.userId, userId), eq(practiceQuestions.type, 'mental-rotation'), isNull(practiceQuestions.lesson))).orderBy(practiceQuestions.id);
    const step = stepAfter(mixed.at(-1)!.step, true);
    expect(levelAt(step)).toBeGreaterThan(levelAt(FIRST_STEP));
    expect(rows.map(row => [row.step, row.level])).toEqual([[step, levelAt(step)], [step, levelAt(step)]]);
  });

  it('go on from the last answered mixed problem of their type, not from one that is still open', async () => {
    const userId = await newUser();
    let open = await storedRow((await currentQuestion(db, log, userId)).id);
    while (open.type !== 'mental-rotation' || open.step === FIRST_STEP) {
      await answer(userId, null, R);
      open = await storedRow((await currentQuestion(db, log, userId)).id);
    }
    const [, row] = await answer(userId, 'mirror-image', R, R);
    expect([row!.step, row!.level]).toEqual([open.step, levelAt(open.step)]);
  });

  it('can be open once in each lesson', async () => {
    const userId = await newUser();
    const row = await storedRow((await currentQuestion(db, log, userId, 'no')).id);
    const again = { userId, type: row.type, step: row.step, level: row.level, seed: row.seed };
    await expect(db.insert(practiceQuestions).values({ ...again, lesson: 'no' })).rejects.toMatchObject({ cause: { constraint: 'practice_questions_one_open_each' } });
    await db.insert(practiceQuestions).values({ ...again, lesson: 'some' });
  });

  it('leave the mixed problems as they are: their open question, their level and their turns', async () => {
    const userId = await newUser();
    const open = await currentQuestion(db, log, userId);
    const first = await currentQuestion(db, log, userId, 'no');
    expect(first.id).not.toBe(open.id);
    expect((await currentQuestion(db, log, userId, 'no')).id).toBe(first.id);
    await answer(userId, 'no', W, W, W, W);
    expect((await currentQuestion(db, log, userId)).id).toBe(open.id);
    const mixed = await answer(userId, null, ...Array<boolean>(8).fill(R));
    const firstOfType = [...new Map(mixed.toReversed().map(row => [row.type, row.step])).values()];
    expect(firstOfType).toEqual(Array(7).fill(FIRST_STEP));
  });
});

describe('what is done of the lessons', () => {
  it('is counted for each lesson of the user alone', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    await answer(other, 'chain', R);
    await answer(userId, null, R);
    const rows = await answer(userId, 'chain', R, R, W, W, W, R, R, R, W, R);
    await currentQuestion(db, log, userId, 'chain');
    const states = await lessonStates(db, log, userId);
    expect(states).toEqual({ ...untouched(), chain: { answered: 10, finishedAt: [rows[7]!.answeredAt], lastRight: 5, lastId: rows[9]!.id } });
    expect(await roundOf(db, log, userId, 'chain', rows[4]!.id)).toEqual({ place: 5, right: 2 });
    expect(await roundOf(db, log, userId, 'chain', rows[7]!.id)).toEqual({ place: 8, right: 5 });
    expect(await roundOf(db, log, userId, 'chain', rows[9]!.id)).toEqual({ place: 2, right: 1 });
    const later = await answer(userId, 'chain', W, W, W, W, W, R);
    expect((await lessonStates(db, log, userId)).chain).toEqual({ answered: 16, finishedAt: [rows[7]!.answeredAt, later[5]!.answeredAt], lastRight: 2, lastId: later[5]!.id });
  });

  it('gives no place to a question from elsewhere, also when the lesson has earlier ones', async () => {
    const userId = await newUser();
    const [[earlier], [mixed], [chain], [others]] = [await answer(userId, 'no', R), await answer(userId, null, R), await answer(userId, 'chain', R), await answer(await newUser(), 'no', R)];
    expect(await roundOf(db, log, userId, 'no', earlier!.id)).toEqual({ place: 1, right: 1 });
    for (const { id } of [mixed!, chain!, others!]) {
      await expect(roundOf(db, log, userId, 'no', id)).rejects.toThrow(`Question ${id} does not belong to the lesson "no"`);
      expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, lesson: 'no', questionId: id, msg: 'Lesson question could not be placed' });
    }
  });

  it('fails loudly on a stored lesson that is not known', async () => {
    const userId = await newUser();
    const [row] = await answer(userId, 'chain', R);
    await db.update(practiceQuestions).set({ lesson: 'other' }).where(eq(practiceQuestions.id, row!.id));
    await expect(lessonStates(db, log, userId)).rejects.toThrow(`Practice question ${row!.id} belongs to the unknown lesson "other"`);
    expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: row!.id, lesson: 'other', msg: 'Practice question belongs to an unknown lesson' });
  });
});
