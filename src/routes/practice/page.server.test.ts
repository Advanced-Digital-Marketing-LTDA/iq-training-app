import { eq } from 'drizzle-orm';
import * as fc from 'fast-check';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { practiceQuestions, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import type { ShownQuestion } from '#lib/server/practice/practice.js';
import { forSome } from '#lib/server/testing/arbitraries.js';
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

const anyPick = fc.nat(100);
const digits = /^\d+$/;
const notFound = { status: 404, message: 'There is no such question' };
/** A text under which a user has no question. */
const noSuchId = fc.oneof(fc.constantFrom('', '0', '-1', '1.5', '99999999999999999999'), fc.integer({ min: 2 ** 30, max: 2 ** 31 }).map(String), fc.string().filter(text => !digits.test(text)));
/** One of the answers that the question has. */
const choiceOf = ({ options }: ShownQuestion, pick: number) => pick % options.length;
const answerTo = async (id: number) => {
  const { type, level, seed } = await stored(id);
  return practiceQuestion(type, level, seed).answer;
};

describe('the practice page', () => {
  it('shows the user’s open question, without the answer, and the same one again', async () => {
    await forSome(fc.integer({ min: 1, max: 3 }), async looks => {
      const user = await newUser();
      const question = await questionFor(user);
      const { type, level, seed } = await stored(question.id);
      const { prompt, options } = practiceQuestion(type, level, seed);
      expect(question).toStrictEqual({ id: question.id, type, level, prompt, options });
      for (let i = 0; i < looks; i++) expect(await questionFor(user)).toEqual(question);
    });
  });

  it('sends a visitor who is not signed in to sign in, whatever they ask for', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    await forSome(fc.record({ id: noSuchId, fields: fc.dictionary(fc.constantFrom('question', 'choice'), fc.string()) }), async ({ id, fields }) => {
      expect(await open(null)).toEqual(signIn);
      expect(await submit(null, fields as Record<string, string>)).toEqual(signIn);
      expect(await openAnswered(null, id)).toEqual(signIn);
    });
  });
});

describe('submitting an answer', () => {
  it('stores it and leads to its explanation, and leads there again when it is sent twice', async () => {
    await forSome(anyPick, async pick => {
      const user = await newUser();
      const question = await questionFor(user);
      const [id, choice] = [question.id, choiceOf(question, pick)];
      for (let i = 0; i < 2; i++) expect(await submit(user, { question: String(id), choice: String(choice) })).toEqual({ status: 303, location: `/practice/${id}` });
      expect((await stored(id)).choice).toBe(choice);
      expect((await questionFor(user)).id).not.toBe(id);
    });
  });

  it('tells a user who already gave another answer, and leads to its explanation', async () => {
    await forSome(anyPick, async pick => {
      const user = await newUser();
      const question = await questionFor(user);
      const [id, choice, other] = [question.id, choiceOf(question, pick), choiceOf(question, (pick % question.options.length) + 1)];
      await submit(user, { question: String(id), choice: String(choice) });
      expect(await submit(user, { question: String(id), choice: String(other) })).toEqual({ status: 409, data: { message: 'You already answered this question.', answered: id } });
      expect((await stored(id)).choice).toBe(choice);
    });
  });

  it('asks for a choice when none was made, and refuses one that is not an option, leaving the question open', async () => {
    const user = await newUser();
    const { id } = await questionFor(user);
    await forSome(fc.dictionary(fc.string().filter(name => name !== 'choice' && name !== 'question'), fc.string()), async more => {
      expect(await submit(user, { ...more, question: String(id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
      expect(logs.lines().at(-1)).toMatchObject({ level: 40, questionId: id, msg: 'Answer sent without a choice' });
    });
    const notAnOption = fc.oneof(fc.integer({ min: 10 }).map(String), fc.integer({ max: -1 }).map(String), fc.constantFrom('', ' ', '1.5', '1e0', '0x1'), fc.string().filter(text => !digits.test(text)));
    await forSome(notAnOption, async choice => expect(await submit(user, { question: String(id), choice })).toMatchObject({ status: 400 }), 30);
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('does not find another user’s question, or one that is not there', async () => {
    const { id } = await questionFor(await newUser());
    const user = await newUser();
    await forSome(fc.oneof(fc.constant(String(id)), noSuchId), async question => expect(await submit(user, { question, choice: '0' })).toEqual(notFound), 20);
    expect(await submit(user, { choice: '0' })).toEqual(notFound);
    expect((await stored(id)).answeredAt).toBeNull();
  });
});

describe('a question that no longer gives the stored result', () => {
  it('is a failure of the app on both pages, not an answer that was saved', async () => {
    await forSome(anyPick, async pick => {
      const user = await newUser();
      const question = await questionFor(user);
      const [id, choice] = [question.id, String(choiceOf(question, pick))];
      await submit(user, { question: String(id), choice });
      const { isRight } = await stored(id);
      await web.db.update(practiceQuestions).set({ isRight: !isRight }).where(eq(practiceQuestions.id, id));
      for (const again of [() => submit(user, { question: String(id), choice }), () => openAnswered(user, String(id))]) {
        await expect(again()).rejects.toThrow(`Practice question ${id} no longer gives the stored result`);
      }
    }, 3);
  });
});

describe('the page of an answered question', () => {
  it('shows the question with the right answer, the user’s own and what was missed', async () => {
    await forSome(anyPick, async pick => {
      const user = await newUser();
      const question = await questionFor(user);
      const [answer, choice] = [await answerTo(question.id), choiceOf(question, pick)];
      await submit(user, { question: String(question.id), choice: String(choice) });
      const { data } = await openAnswered(user, String(question.id));
      expect(data).toMatchObject({ question, isRight: choice === answer, choice, answer });
      expect((data as { missed: unknown[] }).missed.length > 0).toBe(choice !== answer);
    }, 10);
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
    await forSome(fc.oneof(fc.constant(String(id)), noSuchId), async other => expect(await openAnswered(user, other)).toEqual(notFound), 20);
    await forSome(fc.constantFrom(`${id}.0`, ` ${id}`, `+${id}`, `${id}x`), async written => expect(await openAnswered(owner, written)).toMatchObject({ status: 404 }));
  });
});
