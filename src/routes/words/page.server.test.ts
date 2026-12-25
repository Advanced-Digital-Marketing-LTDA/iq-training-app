import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { trainingSessions, users, vocabularyCards } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import type { ShownCard } from '#lib/server/vocabulary/reviews.js';
import { actions, load } from './+page.server.js';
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

describe('the word pages', () => {
  it('are only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    expect(await open(null)).toEqual(signIn);
    expect(await openResult(null, '1')).toEqual(signIn);
    expect(await submit(null, { question: '1', choice: '0' })).toEqual(signIn);
  });

  it('take an answer and lead to its meaning, also when it is sent twice', async () => {
    const user = await newUser();
    const { id, prompt } = await cardFor(user);
    expect(await openResult(user, String(id))).toEqual({ status: 409, message: 'Answer this question first' });
    for (let i = 0; i < 2; i++) expect(await submit(user, { question: String(id), choice: '4' })).toEqual({ status: 303, location: `/words/${id}` });
    expect((await openResult(user, String(id))).data).toMatchObject({ id, entry: { word: prompt }, choice: 4, isRight: false, gapDays: 0, progress: null });
    expect(await submit(user, { question: String(id), choice: '0' })).toEqual({ status: 409, data: { message: 'You already answered this question.', answered: id } });
    expect((await cardFor(user)).id).not.toBe(id);
  });

  it('take no answer without a choice or with one that is not there', async () => {
    const user = await newUser();
    const { id } = await cardFor(user);
    expect(await submit(user, { question: String(id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
    for (const choice of ['5', '-1', 'x', '']) expect(await submit(user, { question: String(id), choice })).toEqual({ status: 400, message: 'That is not one of the answers' });
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('don’t find the card of another user, or one that is not there', async () => {
    const [user, other] = [await newUser(), await newUser()];
    const { id } = await cardFor(other);
    const missing = { status: 404, message: 'There is no such question' };
    for (const question of [String(id), '0', 'x', '99999999999999999999']) expect(await submit(user, { question, choice: '0' })).toEqual(missing);
    expect((await stored(id)).answeredAt).toBeNull();
    await submit(other, { question: String(id), choice: '0' });
    for (const question of [String(id), '0', 'x', '1.5']) expect(await openResult(user, question)).toEqual(missing);
  });

  it('tell how much of the vocabulary of the session is done', async () => {
    const user = await newUser();
    await web.db.insert(trainingSessions).values({ userId: user.id, startedAt: sql`now() - interval '1 hour'` });
    const { id } = await cardFor(user);
    await submit(user, { question: String(id), choice: '4' });
    await web.db.update(vocabularyCards).set({ timeTakenMs: 130_000 }).where(eq(vocabularyCards.id, id));
    expect((await openResult(user, String(id))).data).toMatchObject({ progress: { done: 2, total: 5, unit: 'minutes' } });
  });
});
