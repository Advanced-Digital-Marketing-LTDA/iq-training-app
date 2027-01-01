import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { trainingSessions, users, vocabularyCards } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { forSome } from '#lib/server/testing/arbitraries.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { DONT_KNOW } from '#lib/server/vocabulary/cards.js';
import type { ShownCard } from '#lib/server/vocabulary/reviews.js';
import { wordNamed, WORDS } from '#lib/server/vocabulary/words.js';
import { actions, load } from './+page.server.js';
import WordsPage from './+page.svelte';
import { load as loadResult } from './[id]/+page.server.js';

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

const visit = (loadPage: unknown, user: User | null, path: string, params: Record<string, string> = {}) =>
  outcomeOf(() => (loadPage as (event: unknown) => unknown)(requestEvent(new Request(`https://a.example${path}`), path, localsFor(logs.logger, 'request', user), undefined, params)));
const open = (user: User | null) => visit(load, user, '/words');
const openResult = (user: User | null, id: string) => visit(loadResult, user, `/words/${id}`, { id });
const submit = (user: User | null, fields: Record<string, string>) => outcomeOf(() => actions.default(requestEvent(formPost('https://a.example/words', fields), '/words', localsFor(logs.logger, 'request', user)) as Parameters<typeof actions.default>[0]));

const cardFor = async (user: User) => ((await open(user)).data as { card: ShownCard }).card;
const stored = async (id: number) => (await web.db.select().from(vocabularyCards).where(eq(vocabularyCards.id, id)))[0]!;

/** The text of the page for what the user gets there now, and for what came back from their answer. */
async function pageText(user: User, form: unknown = null): Promise<string> {
  const { body } = render(WordsPage, { props: { data: { ...((await open(user)).data as object), email: user.email } as never, form: form as never, params: {} } });
  return body.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

/** Stores a right answer from just now to every word but the first. */
const knowAllButOne = (user: User) =>
  web.db.insert(vocabularyCards).values(WORDS.slice(1).map(({ word }) => ({ userId: user.id, word, direction: 'meaning', options: [word, '', '', ''], choice: 0, isRight: true, timeTakenMs: 0, answeredAt: sql`now()` })));

const anyChoice = fc.integer({ min: 0, max: DONT_KNOW });
const digits = /^\d+$/;
/** A text under which a user has no card. */
const noSuchId = fc.oneof(fc.constantFrom('', '0', '1.5', '99999999999999999999'), fc.integer({ min: 2 ** 30, max: 2 ** 31 }).map(String), fc.string().filter(text => !digits.test(text)));

describe('the page of a word', () => {
  it('asks for the meaning first and for the word the next time', async () => {
    await forSome(anyChoice, async choice => {
      const user = await newUser();
      const { id, prompt } = await cardFor(user);
      expect(await pageText(user)).toContain(`What does this word mean? ${prompt} `);
      await submit(user, { question: String(id), choice: String(choice) });
      await web.db.update(vocabularyCards).set({ answeredAt: sql`now() - interval '100 days'` }).where(eq(vocabularyCards.id, id));
      const text = await pageText(user);
      const { options } = await cardFor(user);
      const { meaning } = wordNamed(logs.logger, prompt);
      const [question, choices] = text.split('Your answer');
      expect(question).toContain(`Which word has this meaning? ${meaning} `);
      expect(question).not.toContain(` ${prompt} `);
      for (const option of options) expect(choices).toContain(option);
      expect(options).toContain(prompt);
    }, 3);
  });

  it('says how long to wait when nothing is due, and still why an answer was not taken', async () => {
    const user = await newUser();
    await knowAllButOne(user);
    const { id } = await cardFor(user);
    await submit(user, { question: String(id), choice: String(DONT_KNOW) });
    const again = await submit(user, { question: String(id), choice: '0' });
    expect((await open(user)).data).toEqual({ card: null, waitMs: expect.any(Number) });
    const text = await pageText(user, again.data);
    expect(text).toContain('The next one is due in 5 minutes.');
    expect(text).not.toContain('Your answer');
    expect(text).toContain('You already answered this question. See your answer');
  });
});

describe('the word pages', () => {
  it('are only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    await forSome(fc.record({ id: noSuchId, fields: fc.dictionary(fc.constantFrom('question', 'choice'), fc.string()) }), async ({ id, fields }) => {
      expect(await open(null)).toEqual(signIn);
      expect(await openResult(null, id)).toEqual(signIn);
      expect(await submit(null, fields as Record<string, string>)).toEqual(signIn);
    });
  });

  it('take an answer and lead to its meaning, also when it is sent twice', async () => {
    await forSome(fc.uniqueArray(anyChoice, { minLength: 2, maxLength: 2 }), async ([choice, other]) => {
      const user = await newUser();
      const { id, prompt } = await cardFor(user);
      expect(await openResult(user, String(id))).toEqual({ status: 409, message: 'Answer this question first' });
      for (let i = 0; i < 2; i++) expect(await submit(user, { question: String(id), choice: String(choice) })).toEqual({ status: 303, location: `/words/${id}` });
      const isRight = (await stored(id)).options[choice!] === prompt;
      expect((await openResult(user, String(id))).data).toMatchObject({ id, entry: { word: prompt }, choice, isRight, progress: null });
      expect(await submit(user, { question: String(id), choice: String(other) })).toEqual({ status: 409, data: { message: 'You already answered this question.', answered: id } });
      expect((await cardFor(user)).id).not.toBe(id);
    });
  });

  it('take no answer without a choice or with one that is not there', async () => {
    const user = await newUser();
    const { id } = await cardFor(user);
    expect(await submit(user, { question: String(id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
    const notThere = fc.oneof(fc.integer({ min: DONT_KNOW + 1 }).map(String), fc.integer({ max: -1 }).map(String), fc.string().filter(text => !digits.test(text)));
    await forSome(notThere, async choice => expect(await submit(user, { question: String(id), choice })).toEqual({ status: 400, message: 'That is not one of the answers' }), 20);
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('don’t find the card of another user, or one that is not there', async () => {
    const [user, other] = [await newUser(), await newUser()];
    const { id } = await cardFor(other);
    const missing = { status: 404, message: 'There is no such question' };
    const ids = fc.oneof(fc.constant(String(id)), noSuchId);
    await forSome(ids, async question => expect(await submit(user, { question, choice: '0' })).toEqual(missing), 20);
    expect((await stored(id)).answeredAt).toBeNull();
    await submit(other, { question: String(id), choice: '0' });
    await forSome(ids, async question => expect(await openResult(user, question)).toEqual(missing), 20);
  });

  it('tell how much of the vocabulary of the session is done', async () => {
    await forSome(fc.integer({ min: 0, max: 900 }), async seconds => {
      const user = await newUser();
      await web.db.insert(trainingSessions).values({ userId: user.id, startedAt: sql`now() - interval '1 hour'` });
      const { id } = await cardFor(user);
      await submit(user, { question: String(id), choice: String(DONT_KNOW) });
      await web.db.update(vocabularyCards).set({ timeTakenMs: seconds * 1000 }).where(eq(vocabularyCards.id, id));
      // At most five minutes count for one word.
      expect((await openResult(user, String(id))).data).toMatchObject({ progress: { done: Math.floor(Math.min(seconds, 300) / 60), total: 5, unit: 'minutes' } });
    });
  });
});
