import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { practiceQuestions, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { fits, LESSON_NAMES, LESSONS, type LessonName } from '#lib/server/lessons/lessons.js';
import { currentQuestion, type ShownQuestion } from '#lib/server/practice/practice.js';
import { forSome } from '#lib/server/testing/arbitraries.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { practiceQuestion } from '#lib/server/testing/questions.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions as mixedActions } from '../practice/+page.server.js';
import { load as loadAnswered } from '../practice/[id]/+page.server.js';
import { load as loadList } from './+page.server.js';
import { load as loadLesson } from './[name]/+page.server.js';
import { actions, load as loadQuestion } from './[name]/question/+page.server.js';

const logs = captureLogs();
let web: Connection;
beforeAll(async () => {
  web = await connectWebDatabase(inject('databaseUrl'), logs.logger);
});
afterAll(() => web.pool.end());

async function newUser(): Promise<User> {
  const email = `${randomUUID()}@example.com`;
  const [row] = await web.db.insert(users).values({ email }).returning();
  return { id: row!.id, email };
}

const visit = (load: unknown, user: User | null, path: string, params: Record<string, string> = {}) =>
  outcomeOf(() => (load as (event: unknown) => unknown)(requestEvent(new Request(`https://a.example${path}`), path, localsFor(logs.logger, 'request', user), undefined, params)));

const openList = (user: User | null) => visit(loadList, user, '/lessons');
const openLesson = (user: User | null, name: string) => visit(loadLesson, user, `/lessons/${name}`, { name });
const openQuestion = (user: User | null, name: string) => visit(loadQuestion, user, `/lessons/${name}/question`, { name });
const openAnswered = async (user: User, id: number) => (await visit(loadAnswered, user, `/practice/${id}`, { id: String(id) })).data;
const submit = (user: User | null, name: string, fields: Record<string, string>) =>
  outcomeOf(() => actions.default(requestEvent(formPost(`https://a.example/lessons/${name}/question`, fields), '/lessons/[name]/question', localsFor(logs.logger, 'request', user), undefined, { name }) as Parameters<typeof actions.default>[0]));

const stored = async (id: number) => (await web.db.select().from(practiceQuestions).where(eq(practiceQuestions.id, id)))[0]!;
const solved = async (id: number) => {
  const { type, level, seed } = await stored(id);
  return practiceQuestion(type, level, seed);
};

/** Answers the next question of a lesson, and gives its id. */
async function answer(user: User, name: LessonName, isRight: boolean): Promise<number> {
  const { question } = (await openQuestion(user, name)).data as { question: ShownQuestion };
  const { answer, options } = await solved(question.id);
  const choice = isRight ? answer : (answer + 1) % options.length;
  expect(await submit(user, name, { question: String(question.id), choice: String(choice) })).toEqual({ status: 303, location: `/practice/${question.id}` });
  return question.id;
}

const anyLesson = fc.constantFrom(...LESSON_NAMES);
const noLesson = fc.oneof(fc.constantFrom('', 'toString', 'constructor', 'Chain'), fc.string().filter(name => !(LESSON_NAMES as readonly string[]).includes(name)));
const notFound = { status: 404, message: 'There is no such question' };

describe('the lessons', () => {
  it('are only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    await forSome(fc.record({ name: fc.oneof(anyLesson, noLesson), fields: fc.dictionary(fc.constantFrom('question', 'choice'), fc.string()) }), async ({ name, fields }) => {
      expect(await openList(null)).toEqual(signIn);
      expect(await openLesson(null, name)).toEqual(signIn);
      expect(await openQuestion(null, name)).toEqual(signIn);
      expect(await submit(null, name, fields as Record<string, string>)).toEqual(signIn);
    }, 20);
  });

  it('are listed by area with how far this user is, and which one comes next', async () => {
    type List = { next: string; areas: { area: string; lessons: { name: LessonName; inRound: number; timesDone: number; lastRight: number }[] }[] };
    const list = async (whose: User) => (await openList(whose)).data as List;
    const other = await newUser();
    await forSome(fc.record({ lesson: anyLesson, results: fc.array(fc.boolean(), { minLength: 1, maxLength: 11 }) }), async ({ lesson, results }) => {
      const user = await newUser();
      for (const isRight of results) await answer(user, lesson, isRight);
      const { areas, next } = await list(user);
      expect(areas.flatMap(({ lessons }) => lessons.map(({ name }) => name)).toSorted()).toEqual(LESSON_NAMES.toSorted());
      for (const { area, lessons } of areas) for (const { name } of lessons) expect(LESSONS[name].area).toBe(area);
      const inRound = results.length % 8;
      const lastRight = results.length < 8 ? 0 : results.slice(0, 8).filter(Boolean).length;
      const begun = ({ areas }: List) => areas.flatMap(({ lessons }) => lessons).filter(state => state.inRound + state.timesDone > 0);
      expect(begun(await list(user))).toEqual([{ name: lesson, inRound, timesDone: Math.floor(results.length / 8), lastRight }]);
      expect(next === lesson).toBe(inRound > 0);
      for (let answered = inRound; answered > 0 && answered < 8; answered++) await answer(user, lesson, true);
      // Once a lesson's round is over, the next one comes from an area that is further behind.
      expect(LESSONS[(await list(user)).next as LessonName].area).not.toBe(LESSONS[lesson].area);
      expect(begun(await list(other))).toEqual([]);
      expect((await list(other)).next).toBe(LESSON_NAMES[0]);
    }, 3);
  });

  it('have none under another name', async () => {
    const user = await newUser();
    const missing = { status: 404, message: 'There is no such lesson' };
    await forSome(noLesson, async name => {
      expect(await openLesson(user, name)).toEqual(missing);
      expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId: user.id, lesson: name, reason: 'no-lesson', msg: 'Lesson request refused' });
      expect(await openQuestion(user, name)).toEqual(missing);
      expect(await submit(user, name, { question: '1', choice: '0' })).toEqual(missing);
    }, 20);
    expect(await web.db.$count(practiceQuestions, eq(practiceQuestions.userId, user.id))).toBe(0);
  });
});

describe('a lesson', () => {
  it('works through its example with the answer, and tells where the user is, without asking a question', async () => {
    await forSome(fc.record({ lesson: anyLesson, answered: fc.integer({ min: 1, max: 3 }) }), async ({ lesson, answered }) => {
      const user = await newUser();
      const { type, level, seed } = LESSONS[lesson].example;
      const { prompt, options, answer: right } = practiceQuestion(type, level, seed);
      expect((await openLesson(user, lesson)).data).toEqual({ name: lesson, example: { id: 0, type, prompt, options }, answer: right, inRound: 0, total: 8 });
      expect(await web.db.$count(practiceQuestions, eq(practiceQuestions.userId, user.id))).toBe(0);
      for (let i = 0; i < answered; i++) await answer(user, lesson, true);
      expect((await openLesson(user, lesson)).data).toMatchObject({ inRound: answered });
    });
  });

  it('asks its own questions one after the other, without their answers', async () => {
    await forSome(anyLesson, async lesson => {
      const user = await newUser();
      for (const place of [1, 2]) {
        const { data } = await openQuestion(user, lesson);
        const { question } = data as { question: ShownQuestion };
        const { type, level } = await stored(question.id);
        const full = await solved(question.id);
        expect(data).toStrictEqual({ name: lesson, place, total: 8, question: { id: question.id, type, level, prompt: full.prompt, options: full.options } });
        expect(fits(lesson, full)).toBe(true);
        expect((await openQuestion(user, lesson)).data).toEqual(data);
        await answer(user, lesson, true);
      }
    });
  });

  it('takes no answer without a choice or with one that is not there, none to a question of another user, and only one', async () => {
    await forSome(fc.record({ lesson: anyLesson, choice: fc.oneof(fc.integer({ min: 10 }).map(String), fc.string().filter(text => !/^\d+$/.test(text))) }), async ({ lesson, choice }) => {
      const [user, other] = [await newUser(), await newUser()];
      const { question } = (await openQuestion(user, lesson)).data as { question: ShownQuestion };
      const id = String(question.id);
      expect(await submit(user, lesson, { question: id })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
      expect(await submit(other, lesson, { question: id, choice: '0' })).toEqual(notFound);
      expect(await submit(user, lesson, { question: id, choice })).toMatchObject({ status: 400 });
      expect((await stored(question.id)).answeredAt).toBeNull();
      await submit(user, lesson, { question: id, choice: '0' });
      expect(await submit(user, lesson, { question: id, choice: '1' })).toEqual({ status: 409, data: { message: 'You already answered this question.', answered: question.id } });
    });
  });
});

describe('a question from elsewhere', () => {
  it('is not answered on the page of a lesson, and a lesson question not among the mixed problems', async () => {
    await forSome(fc.uniqueArray(anyLesson, { minLength: 2, maxLength: 2 }), async ([lesson, elsewhere]) => {
      const user = await newUser();
      const mixed = await currentQuestion(web.db, logs.logger, user.id);
      const other = await currentQuestion(web.db, logs.logger, user.id, elsewhere!);
      for (const { id } of [mixed, other]) {
        expect(await submit(user, lesson!, { question: String(id), choice: '0' })).toEqual(notFound);
        expect(logs.lines()).toContainEqual(expect.objectContaining({ level: 40, userId: user.id, questionId: id, lesson, reason: 'not-found', msg: 'Practice request refused' }));
      }
      const toMixed = requestEvent(formPost('https://a.example/practice', { question: String(other.id), choice: '0' }), '/practice', localsFor(logs.logger, 'request', user));
      expect(await outcomeOf(() => mixedActions.default(toMixed as Parameters<typeof mixedActions.default>[0]))).toEqual(notFound);
      for (const { id } of [mixed, other]) expect((await stored(id)).answeredAt).toBeNull();
    });
  });
});

describe('the explanation of an answer', () => {
  it('leads a missed rule to a lesson of the same area, and tells the place in the lesson', async () => {
    await forSome(fc.record({ lesson: anyLesson, results: fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }) }), async ({ lesson, results }) => {
      const user = await newUser();
      const ids = [];
      for (const isRight of results) ids.push(await answer(user, lesson, isRight));
      for (const [i, isRight] of results.entries()) {
        const explained = (await openAnswered(user, ids[i]!)) as { missed: { lesson: LessonName }[] };
        expect(explained).toMatchObject({ isRight, lesson: { name: lesson, place: i + 1, right: results.slice(0, i + 1).filter(Boolean).length, total: 8 } });
        expect(explained.missed.length > 0).toBe(!isRight);
        for (const missed of explained.missed) expect(LESSONS[missed.lesson].area).toBe(LESSONS[lesson].area);
      }
    }, 3);
  });
});
