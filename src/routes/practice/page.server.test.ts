import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { practiceQuestions, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import type { ShownQuestion } from '#lib/server/practice/practice.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { practiceQuestion } from '#lib/server/testing/questions.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions, load } from './+page.server.js';
import { load as loadAnswered } from './[id]/+page.server.js';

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

const locals = (user: User | null) => localsFor(logs.logger, 'request', user);

async function open(user: User | null) {
  const event = requestEvent(new Request('https://a.example/practice'), '/practice', locals(user));
  return outcomeOf(() => load(event as unknown as Parameters<typeof load>[0]));
}

/** The user's open question, as their page gets it. */
const questionFor = async (user: User) => ((await open(user)).data as { question: ShownQuestion }).question;

async function submit(user: User | null, fields: Record<string, string>) {
  const event = requestEvent(formPost('https://a.example/practice', fields), '/practice', locals(user));
  return outcomeOf(() => actions.default(event as Parameters<typeof actions.default>[0]));
}

async function openAnswered(user: User | null, id: string) {
  const event = requestEvent(new Request(`https://a.example/practice/${id}`), '/practice/[id]', locals(user), undefined, { id });
  return outcomeOf(() => loadAnswered(event as unknown as Parameters<typeof loadAnswered>[0]));
}

const stored = async (id: number) => (await web.db.select().from(practiceQuestions).where(eq(practiceQuestions.id, id)))[0]!;

describe('the practice page', () => {
  it('shows the user’s open question, without the answer, and the same one again', async () => {
    const user = await newUser();
    const question = await questionFor(user);
    const { type, level, seed } = await stored(question.id);
    const { prompt, options } = practiceQuestion(type, level, seed);
    expect(question).toStrictEqual({ id: question.id, type, level, prompt, options });
    expect(await questionFor(user)).toEqual(question);
  });

  it('sends a visitor who is not signed in to sign in, whatever they ask for', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    expect(await open(null)).toEqual(signIn);
    expect(await submit(null, { question: '1', choice: '0' })).toEqual(signIn);
    expect(await openAnswered(null, '1')).toEqual(signIn);
  });
});

describe('submitting an answer', () => {
  it('stores it and leads to its explanation, and leads there again when it is sent twice', async () => {
    const user = await newUser();
    const { id } = await questionFor(user);
    for (let i = 0; i < 2; i++) expect(await submit(user, { question: String(id), choice: '1' })).toEqual({ status: 303, location: `/practice/${id}` });
    expect((await stored(id)).choice).toBe(1);
    expect((await questionFor(user)).id).not.toBe(id);
  });

  it('tells a user who already gave another answer, and leads to its explanation', async () => {
    const user = await newUser();
    const { id } = await questionFor(user);
    await submit(user, { question: String(id), choice: '1' });
    expect(await submit(user, { question: String(id), choice: '0' })).toEqual({ status: 409, data: { message: 'You already answered this question.', answered: id } });
    expect((await stored(id)).choice).toBe(1);
  });

  it('asks for a choice when none was made, and leaves the question open', async () => {
    const user = await newUser();
    const { id } = await questionFor(user);
    expect(await submit(user, { question: String(id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, questionId: id, msg: 'Answer sent without a choice' });
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it.each(['', ' ', 'x', '-1', '1.5', '99', '1e0', '0x1'])('refuses the choice "%s", which is not an option', async choice => {
    const user = await newUser();
    const { id } = await questionFor(user);
    expect(await submit(user, { question: String(id), choice })).toMatchObject({ status: 400 });
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('does not find another user’s question, or one that is not there', async () => {
    const { id } = await questionFor(await newUser());
    const user = await newUser();
    for (const question of [String(id), '0', '99999999999999999999', 'x', '']) expect(await submit(user, { question, choice: '0' })).toEqual({ status: 404, message: 'There is no such question' });
    expect(await submit(user, { choice: '0' })).toEqual({ status: 404, message: 'There is no such question' });
    expect((await stored(id)).answeredAt).toBeNull();
  });
});

describe('a question that no longer gives the stored result', () => {
  it('is a failure of the app on both pages, not an answer that was saved', async () => {
    const user = await newUser();
    const { id } = await questionFor(user);
    await submit(user, { question: String(id), choice: '0' });
    const { isRight } = await stored(id);
    await web.db.update(practiceQuestions).set({ isRight: !isRight }).where(eq(practiceQuestions.id, id));
    for (const again of [() => submit(user, { question: String(id), choice: '0' }), () => openAnswered(user, String(id))]) {
      await expect(again()).rejects.toThrow(`Practice question ${id} no longer gives the stored result`);
    }
  });
});

describe('the page of an answered question', () => {
  it('shows the question with the right answer, the user’s own and what was missed', async () => {
    const user = await newUser();
    const question = await questionFor(user);
    const { type, level, seed } = await stored(question.id);
    const { answer } = practiceQuestion(type, level, seed);
    const choice = answer === 0 ? 1 : 0;
    await submit(user, { question: String(question.id), choice: String(choice) });
    const { data } = await openAnswered(user, String(question.id));
    expect(data).toMatchObject({ question, isRight: false, choice, answer });
    expect((data as { missed: unknown[] }).missed.length).toBeGreaterThan(0);
  });

  it('gives no help before the user has answered', async () => {
    const user = await newUser();
    const { id } = await questionFor(user);
    expect(await openAnswered(user, String(id))).toEqual({ status: 409, message: 'Answer this question first' });
  });

  it('is not found for another user, or for anything that is not a question', async () => {
    const owner = await newUser();
    const { id } = await questionFor(owner);
    await submit(owner, { question: String(id), choice: '0' });
    const user = await newUser();
    for (const other of [String(id), '0', '-1', '1.5', 'x', '99999999999999999999']) expect(await openAnswered(user, other)).toEqual({ status: 404, message: 'There is no such question' });
    expect(await openAnswered(owner, `${id}.0`)).toMatchObject({ status: 404 });
  });
});
