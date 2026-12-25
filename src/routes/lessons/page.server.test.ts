import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { practiceQuestions, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { fits, LESSON_NAMES, LESSONS, type LessonName } from '#lib/server/lessons/lessons.js';
import { currentQuestion, type ShownQuestion } from '#lib/server/practice/practice.js';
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

describe('the lessons', () => {
  it('are only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    expect(await openList(null)).toEqual(signIn);
    expect(await openLesson(null, 'chain')).toEqual(signIn);
    expect(await openQuestion(null, 'chain')).toEqual(signIn);
    for (const name of ['chain', 'other']) expect(await submit(null, name, { question: '1', choice: '0' })).toEqual(signIn);
  });

  it('are listed by area with how far this user is, and which one comes next', async () => {
    const [user, other] = [await newUser(), await newUser()];
    for (let i = 0; i < 10; i++) await answer(user, 'chain', i % 4 === 0);
    type List = { next: string; areas: { area: string; lessons: { name: LessonName; inRound: number; timesDone: number; lastRight: number }[] }[] };
    const list = async (whose: User) => (await openList(whose)).data as List;
    const { areas, next } = await list(user);
    expect(next).toBe('chain');
    expect(areas.flatMap(({ lessons }) => lessons.map(({ name }) => name)).toSorted()).toEqual(LESSON_NAMES.toSorted());
    for (const { area, lessons } of areas) for (const { name } of lessons) expect(LESSONS[name].area).toBe(area);
    const stateIn = ({ areas }: List) => areas.flatMap(({ lessons }) => lessons).filter(({ inRound, timesDone }) => inRound + timesDone > 0);
    expect(stateIn(await list(user))).toEqual([{ name: 'chain', inRound: 2, timesDone: 1, lastRight: 2 }]);
    expect(await list(other)).toMatchObject({ next: 'one-feature' });
    expect(stateIn(await list(other))).toEqual([]);
  });

  it.each(['other', '', 'toString', 'Chain'])('have none called "%s"', async name => {
    const user = await newUser();
    const missing = { status: 404, message: 'There is no such lesson' };
    expect(await openLesson(user, name)).toEqual(missing);
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId: user.id, lesson: name, reason: 'no-lesson', msg: 'Lesson request refused' });
    expect(await openQuestion(user, name)).toEqual(missing);
    expect(await submit(user, name, { question: '1', choice: '0' })).toEqual(missing);
    expect(await web.db.$count(practiceQuestions, eq(practiceQuestions.userId, user.id))).toBe(0);
  });
});

describe('a lesson', () => {
  it('works through its example with the answer, and tells where the user is, without asking a question', async () => {
    const user = await newUser();
    const { type, level, seed } = LESSONS['two-series'].example;
    const { prompt, options, answer: right } = practiceQuestion(type, level, seed);
    expect((await openLesson(user, 'two-series')).data).toEqual({ name: 'two-series', example: { id: 0, type, prompt, options }, answer: right, inRound: 0, total: 8 });
    expect(await web.db.$count(practiceQuestions, eq(practiceQuestions.userId, user.id))).toBe(0);
    await answer(user, 'two-series', true);
    expect((await openLesson(user, 'two-series')).data).toMatchObject({ inRound: 1 });
  });

  it('asks its own questions one after the other, without their answers', async () => {
    const user = await newUser();
    for (const place of [1, 2]) {
      const { data } = await openQuestion(user, 'no');
      const { question } = data as { question: ShownQuestion };
      const { type, level } = await stored(question.id);
      const full = await solved(question.id);
      expect(data).toStrictEqual({ name: 'no', place, total: 8, question: { id: question.id, type, level, prompt: full.prompt, options: full.options } });
      expect(fits('no', full)).toBe(true);
      expect((await openQuestion(user, 'no')).data).toEqual(data);
      await answer(user, 'no', true);
    }
  });

  it('takes no answer without a choice, and none to a question of another user', async () => {
    const [user, other] = [await newUser(), await newUser()];
    const { question } = (await openQuestion(user, 'no')).data as { question: ShownQuestion };
    expect(await submit(user, 'no', { question: String(question.id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
    expect(await submit(other, 'no', { question: String(question.id), choice: '0' })).toEqual({ status: 404, message: 'There is no such question' });
    expect(await submit(user, 'no', { question: String(question.id), choice: '99' })).toMatchObject({ status: 400 });
    expect((await stored(question.id)).answeredAt).toBeNull();
    await submit(user, 'no', { question: String(question.id), choice: '0' });
    expect(await submit(user, 'no', { question: String(question.id), choice: '1' })).toEqual({ status: 409, data: { message: 'You already answered this question.', answered: question.id } });
  });
});

describe('a question from elsewhere', () => {
  it('is not answered on the page of a lesson, and a lesson question not among the mixed problems', async () => {
    const user = await newUser();
    const mixed = await currentQuestion(web.db, logs.logger, user.id);
    const chain = await currentQuestion(web.db, logs.logger, user.id, 'chain');
    const missing = { status: 404, message: 'There is no such question' };
    for (const { id } of [mixed, chain]) {
      expect(await submit(user, 'no', { question: String(id), choice: '0' })).toEqual(missing);
      expect(logs.lines()).toContainEqual(expect.objectContaining({ level: 40, userId: user.id, questionId: id, lesson: 'no', reason: 'not-found', msg: 'Practice request refused' }));
    }
    const toMixed = requestEvent(formPost('https://a.example/practice', { question: String(chain.id), choice: '0' }), '/practice', localsFor(logs.logger, 'request', user));
    expect(await outcomeOf(() => mixedActions.default(toMixed as Parameters<typeof mixedActions.default>[0]))).toEqual(missing);
    for (const { id } of [mixed, chain]) expect((await stored(id)).answeredAt).toBeNull();
  });
});

describe('the explanation of an answer', () => {
  it('leads a missed rule to its lesson, and tells the place in the lesson', async () => {
    const user = await newUser();
    const ids = [];
    for (let i = 0; i < 8; i++) ids.push(await answer(user, 'same-step', i > 1));
    expect(await openAnswered(user, ids[0]!)).toMatchObject({ isRight: false, lesson: { name: 'same-step', place: 1, right: 0, total: 8 }, missed: [{ lesson: 'same-step' }] });
    expect(await openAnswered(user, ids[7]!)).toMatchObject({ isRight: true, lesson: { name: 'same-step', place: 8, right: 6, total: 8 }, missed: [] });
  });
});
