import * as fc from 'fast-check';
import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { practiceQuestions, users } from '../db/schema.js';
import { FIRST_STEP, levelAt, stepAfter } from '../practice/difficulty.js';
import { answerQuestion, currentQuestion } from '../practice/practice.js';
import { AREA_NAMES, type AreaName } from '../questions/areas.js';
import { MIN_LEVEL } from '../questions/index.js';
import { forSome } from '../testing/arbitraries.js';
import { appConnection } from '../testing/database.js';
import { practiceQuestion } from '../testing/questions.js';
import { fits, LESSON_NAMES, LESSONS, type LessonName } from './lessons.js';
import { LESSON_QUESTIONS, lessonStates, type LessonStates, nextLesson, roundOf } from './progress.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

const anyMinutes = fc.integer({ min: 1, max: 30 });
const anyShares = fc.record({ patterns: anyMinutes, numbers: anyMinutes, spatial: anyMinutes, logic: anyMinutes });
const anyArea = fc.constantFrom(...AREA_NAMES);
const untouched = () => Object.fromEntries(LESSON_NAMES.map(name => [name, { answered: 0, finishedAt: [], lastRight: 0, lastId: 0 }])) as unknown as LessonStates;

/** Finishes the next lesson over and over, and gives the names in order. */
function follow(count: number, minutes: Record<AreaName, number>, rightIn: (name: LessonName) => number = () => LESSON_QUESTIONS): LessonName[] {
  const states = untouched();
  return Array.from({ length: count }, () => {
    const name = nextLesson(states, minutes);
    states[name] = { answered: states[name].answered + LESSON_QUESTIONS, finishedAt: [...states[name].finishedAt, new Date()], lastRight: rightIn(name), lastId: 1 };
    return name;
  });
}
const inArea = (names: readonly LessonName[], area: AreaName) => names.filter(name => LESSONS[name].area === area);

describe('the next lesson', () => {
  it('goes through all lessons once, in the order they have within each area, whatever share of the minutes an area has', async () => {
    await fc.assert(
      fc.property(anyShares, shares => {
        const names = follow(LESSON_NAMES.length, shares);
        expect(new Set(names)).toEqual(new Set(LESSON_NAMES));
        for (const area of AREA_NAMES) expect(inArea(names, area)).toEqual(inArea(LESSON_NAMES, area));
      })
    );
  });

  it('takes the areas in turn when they have equal minutes, and comes more often from one with more', async () => {
    await fc.assert(
      fc.property(anyMinutes, anyArea, anyMinutes, fc.integer({ min: 1, max: 16 }), (each, area, more, count) => {
        const even = { patterns: each, numbers: each, spatial: each, logic: each };
        const names = follow(count, even);
        const turns = Math.floor(count / AREA_NAMES.length);
        for (const other of AREA_NAMES) expect(inArea(names, other).length).toBeGreaterThanOrEqual(turns);
        expect(inArea(follow(count, { ...even, [area]: each + more }), area).length).toBeGreaterThanOrEqual(inArea(names, area).length);
      })
    );
    const even = { patterns: 5, numbers: 5, spatial: 5, logic: 5 };
    await fc.assert(
      fc.property(anyArea, area => {
        expect(inArea(follow(8, { ...even, [area]: 20 }), area).length).toBeGreaterThan(2);
      })
    );
  });

  it('starts over with the lessons that had the fewest right answers, once all are finished', async () => {
    const right = fc.array(fc.nat(LESSON_QUESTIONS), { minLength: LESSON_NAMES.length, maxLength: LESSON_NAMES.length });
    await fc.assert(
      fc.property(anyShares, right, (shares, right) => {
        const rightIn = (name: LessonName) => right[LESSON_NAMES.indexOf(name)]!;
        const again = follow(2 * LESSON_NAMES.length, shares, rightIn).slice(LESSON_NAMES.length);
        expect(new Set(again)).toEqual(new Set(LESSON_NAMES));
        expect(again.map(rightIn)).toEqual(right.toSorted((a, b) => a - b));
      })
    );
  });

  it('is the one that is under way, and the latest of these when there are several', async () => {
    const underWay = fc.uniqueArray(fc.record({ name: fc.constantFrom(...LESSON_NAMES), answered: fc.integer({ min: 1, max: 40 }).filter(answered => answered % LESSON_QUESTIONS !== 0), lastId: fc.nat() }), { minLength: 1, selector: ({ name }) => name });
    await fc.assert(
      fc.property(underWay.filter(lessons => new Set(lessons.map(({ lastId }) => lastId)).size === lessons.length), anyShares, (lessons, shares) => {
        const states = untouched();
        for (const { name, answered, lastId } of lessons) states[name] = { answered, finishedAt: [], lastRight: 0, lastId };
        expect(nextLesson(states, shares)).toBe(lessons.toSorted((a, b) => b.lastId - a.lastId)[0]!.name);
      })
    );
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

const R = true;
const anyLesson = fc.constantFrom(...LESSON_NAMES);
const anyResults = (min: number, max: number) => fc.array(fc.boolean(), { minLength: min, maxLength: max });
/** The level of the lesson for this type that is nearest to the wanted one. */
const nearest = (lesson: LessonName, type: string, wanted: number) => (LESSONS[lesson].asks as Record<string, readonly number[]>)[type]!.toSorted((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))[0];

describe('the questions of a lesson', () => {
  it('use its rule, begin each round with the easiest and go on at the level of the mixed problems', async () => {
    await forSome(
      fc.record({ lesson: anyLesson, results: anyResults(9, 11) }),
      async ({ lesson, results }) => {
        const userId = await newUser();
        const rows = await answer(userId, lesson, ...results);
        for (const [i, { type, level, step, seed, ...row }] of rows.entries()) {
          expect(fits(lesson, practiceQuestion(type, level, seed))).toBe(true);
          expect({ step, lesson: row.lesson }).toEqual({ step: FIRST_STEP, lesson });
          expect(level).toBe(nearest(lesson, type, i % LESSON_QUESTIONS === 0 ? MIN_LEVEL : levelAt(FIRST_STEP)));
        }
      },
      3
    );
  });

  it('follow the user to another level, and stay there whatever is answered in the lesson', async () => {
    await forSome(
      fc.record({ lesson: fc.constantFrom<LessonName>('mirror-image', 'count-arms'), results: anyResults(2, 4) }),
      async ({ lesson, results }) => {
        const userId = await newUser();
        // Only right answers take every type up, so each lesson question starts from a higher step than a new user has.
        await answer(userId, null, ...Array<boolean>(48).fill(R));
        const [, ...rows] = await answer(userId, lesson, ...results);
        const mixed = await db.select().from(practiceQuestions).where(and(eq(practiceQuestions.userId, userId), eq(practiceQuestions.type, 'mental-rotation'), isNull(practiceQuestions.lesson))).orderBy(practiceQuestions.id);
        const step = stepAfter(mixed.at(-1)!.step, true);
        expect(levelAt(step)).toBeGreaterThan(levelAt(FIRST_STEP));
        for (const row of rows) expect([row.step, row.level]).toEqual([step, levelAt(step)]);
      },
      2
    );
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
    await forSome(fc.uniqueArray(anyLesson, { minLength: 2, maxLength: 2 }), async ([lesson, other]) => {
      const userId = await newUser();
      const row = await storedRow((await currentQuestion(db, log, userId, lesson!)).id);
      const again = { userId, type: row.type, step: row.step, level: row.level, seed: row.seed };
      await expect(db.insert(practiceQuestions).values({ ...again, lesson: lesson! })).rejects.toMatchObject({ cause: { constraint: 'practice_questions_one_open_each' } });
      await db.insert(practiceQuestions).values({ ...again, lesson: other! });
    });
  });

  it('leave the mixed problems as they are: their open question, their level and their turns', async () => {
    await forSome(
      fc.record({ lesson: anyLesson, results: anyResults(1, 5) }),
      async ({ lesson, results }) => {
        const userId = await newUser();
        const open = await currentQuestion(db, log, userId);
        const first = await currentQuestion(db, log, userId, lesson);
        expect(first.id).not.toBe(open.id);
        expect((await currentQuestion(db, log, userId, lesson)).id).toBe(first.id);
        await answer(userId, lesson, ...results);
        expect((await currentQuestion(db, log, userId)).id).toBe(open.id);
        const mixed = await answer(userId, null, ...Array<boolean>(8).fill(R));
        const firstOfType = [...new Map(mixed.toReversed().map(row => [row.type, row.step])).values()];
        expect(firstOfType).toEqual(Array(7).fill(FIRST_STEP));
      },
      3
    );
  });
});

describe('what is done of the lessons', () => {
  it('is counted in rounds for each lesson of the user alone', async () => {
    await forSome(
      fc.record({ lessons: fc.uniqueArray(anyLesson, { minLength: 2, maxLength: 2 }), results: anyResults(1, 18) }),
      async ({ lessons: [lesson, elsewhere], results }) => {
        const [userId, other] = [await newUser(), await newUser()];
        await answer(other, lesson!, R);
        await answer(userId, null, R);
        await answer(userId, elsewhere!, R);
        const rows = await answer(userId, lesson!, ...results);
        await currentQuestion(db, log, userId, lesson!);
        const roundEnds = rows.filter((_, i) => (i + 1) % LESSON_QUESTIONS === 0);
        const lastFull = results.slice(0, roundEnds.length * LESSON_QUESTIONS).slice(-LESSON_QUESTIONS);
        expect((await lessonStates(db, log, userId))[lesson!]).toEqual({ answered: results.length, finishedAt: roundEnds.map(row => row.answeredAt), lastRight: lastFull.filter(Boolean).length, lastId: rows.at(-1)!.id });
        for (const [i, { id }] of rows.entries()) {
          const round = results.slice(i - (i % LESSON_QUESTIONS), i + 1);
          expect(await roundOf(db, log, userId, lesson!, id)).toEqual({ place: round.length, right: round.filter(Boolean).length });
        }
      },
      3
    );
  });

  it('gives no place to a question from elsewhere, also when the lesson has earlier ones', async () => {
    await forSome(
      fc.uniqueArray(anyLesson, { minLength: 2, maxLength: 2 }),
      async ([lesson, elsewhere]) => {
        const userId = await newUser();
        const [[earlier], [mixed], [another], [others]] = [await answer(userId, lesson!, R), await answer(userId, null, R), await answer(userId, elsewhere!, R), await answer(await newUser(), lesson!, R)];
        expect(await roundOf(db, log, userId, lesson!, earlier!.id)).toEqual({ place: 1, right: 1 });
        for (const { id } of [mixed!, another!, others!]) {
          await expect(roundOf(db, log, userId, lesson!, id)).rejects.toThrow(`Question ${id} does not belong to the lesson "${lesson}"`);
          expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, lesson, questionId: id, msg: 'Lesson question could not be placed' });
        }
      },
      3
    );
  });

  it('fails loudly on a stored lesson that is not known', async () => {
    await forSome(
      fc.string({ unit: 'grapheme-ascii' }).filter(name => !(LESSON_NAMES as readonly string[]).includes(name)),
      async unknown => {
        const userId = await newUser();
        const [row] = await answer(userId, 'chain', R);
        await db.update(practiceQuestions).set({ lesson: unknown }).where(eq(practiceQuestions.id, row!.id));
        await expect(lessonStates(db, log, userId)).rejects.toThrow(`Practice question ${row!.id} belongs to the unknown lesson "${unknown}"`);
        expect(logs.lines().at(-1)).toMatchObject({ level: 50, userId, questionId: row!.id, lesson: unknown, msg: 'Practice question belongs to an unknown lesson' });
      }
    );
  });
});
