import type { Points } from '#lib/server/checks/score.js';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import { sayRange, signed } from '#lib/checks/words.js';
import type { OpenQuestion, Overview } from '#lib/server/checks/checks.js';
import type { Connection } from '#lib/server/db/client.js';
import { checkQuestions, checks, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions, load } from './+page.server.js';
import ChecksPage from './+page.svelte';
import { actions as questionActions, load as loadQuestion } from './question/+page.server.js';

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

const eventFor = (user: User | null, path: string, fields?: Record<string, string>) => {
  const url = `https://a.example${path}`;
  return requestEvent(fields ? formPost(url, fields) : new Request(url), path, localsFor(logs.logger, 'request', user));
};
const overview = (user: User | null) => outcomeOf(() => load(eventFor(user, '/checks') as unknown as Parameters<typeof load>[0]));
const start = (user: User | null) => outcomeOf(() => actions.default(eventFor(user, '/checks', {}) as Parameters<typeof actions.default>[0]));
const open = (user: User | null) => outcomeOf(() => loadQuestion(eventFor(user, '/checks/question') as unknown as Parameters<typeof loadQuestion>[0]));
const submit = (user: User | null, fields: Record<string, string>) => outcomeOf(() => questionActions.default(eventFor(user, '/checks/question', fields) as Parameters<typeof questionActions.default>[0]));

const stored = async (id: number) => (await web.db.select().from(checkQuestions).where(eq(checkQuestions.id, id)))[0]!;

/** A user with a check that is open at its first question. */
async function inCheck() {
  const user = await newUser();
  await start(user);
  return { user, id: ((await open(user)).data as OpenQuestion).question.id };
}

/** Answers every question of the user's open check but the last one. */
async function skipToLast(user: User) {
  const own = web.db.select({ id: checks.id }).from(checks).where(and(eq(checks.userId, user.id), isNull(checks.finishedAt)));
  const rows = await web.db.select().from(checkQuestions).where(eq(checkQuestions.checkId, own)).orderBy(asc(checkQuestions.place));
  for (const { id } of rows.slice(0, -1)) await web.db.update(checkQuestions).set({ shownAt: sql`now()`, timesShown: 1, choice: 0, isRight: false, timeTakenMs: 1, answeredAt: sql`now()` }).where(eq(checkQuestions.id, id));
}

describe('a visitor who is not signed in', () => {
  it('is sent to sign in, whatever they ask for', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    expect(await overview(null)).toEqual(signIn);
    expect(await start(null)).toEqual(signIn);
    expect(await open(null)).toEqual(signIn);
    expect(await submit(null, { question: '1', choice: '0' })).toEqual(signIn);
  });
});

describe('the checks page', () => {
  it('starts the first check once, and goes on with it', async () => {
    const user = await newUser();
    expect(await overview(user)).toEqual({ data: { open: null, next: { count: 100, opensInDays: 0 }, isExtended: false, trend: null } });
    for (let i = 0; i < 2; i++) expect(await start(user)).toEqual({ status: 303, location: '/checks/question' });
    expect(await overview(user)).toEqual({ data: { open: { done: 0, count: 100 }, next: null, isExtended: false, trend: null } });
  });

  it('refuses to start a check that is not due', async () => {
    const { user } = await inCheck();
    await skipToLast(user);
    const { question } = (await open(user)).data as OpenQuestion;
    await submit(user, { question: String(question.id), choice: '0' });
    expect(await start(user)).toEqual({ status: 409, message: 'There is no check to start now' });
  });
});

describe('the words of the checks page', () => {
  it('tell how long the next check is', async () => {
    const user = await newUser();
    const { data } = (await overview(user)) as { data: Overview };
    const { body } = render(ChecksPage, { props: { data: { ...data, email: user.email }, form: null, params: {} } });
    expect(body).toContain(`${data.next!.count} questions and takes about 75 minutes`);
  });
});

describe('the end of the program on the checks page', () => {
  const textOf = (gain: Points, isExtended: boolean) => {
    const next = isExtended ? { count: 20, opensInDays: 3 } : null;
    const trend = { gain, checks: [{ week: 0, points: 0, low: -5, high: 5 }, { week: 12, ...gain }] };
    return render(ChecksPage, { props: { data: { open: null, next, isExtended, trend, email: 'a@example.com' }, form: null, params: {} } }).body;
  };
  const clear = { points: 10, low: 1, high: 19 };
  const unclear = { points: 5, low: -4, high: 14 };
  const ends = 'Your gain is clear, so';
  const last = 'That was the last check';
  const goesOn = 'You are past week 12';

  it.each([
    ['ends with a clear gain', clear, false, ends],
    ['ends without one', unclear, false, last],
    ['goes on', unclear, true, goesOn]
  ])('%s', (_, gain, isExtended, said) => {
    const text = textOf(gain, isExtended);
    expect([ends, last, goesOn].filter(line => text.includes(line))).toEqual([said]);
  });
});

describe('the score on the checks page', () => {
  it('has a trend only from the second check on', async () => {
    const { user } = await inCheck();
    const finish = async () => {
      await skipToLast(user);
      const { question } = (await open(user)).data as OpenQuestion;
      await submit(user, { question: String(question.id), choice: '0' });
      const data = (await overview(user)).data as Overview;
      return { trend: data.trend!, html: render(ChecksPage, { props: { data: { ...data, email: user.email }, form: null, params: {} } }).body };
    };
    const first = await finish();
    expect(first.html).not.toContain('Trend since');
    await web.db.update(checks).set({ startedAt: sql`${checks.startedAt} - interval '7 days'` }).where(eq(checks.userId, user.id));
    await start(user);
    const { trend, html } = await finish();
    expect(html).toContain(`<strong>${signed(trend.gain!.points)} points</strong>, with a range of ${sayRange(trend.gain!)}`);
    expect(html).toContain('class="trend');
  });
});

describe('the question of a check', () => {
  it('leads back to the checks when none is open', async () => {
    expect(await open(await newUser())).toEqual({ status: 303, location: '/checks' });
  });

  it('is followed by the next one, and the last one by the checks', async () => {
    const { user, id } = await inCheck();
    const answer = (question: number) => submit(user, { question: String(question), choice: '1' });
    const next = { status: 303, location: '/checks/question' };
    expect(await answer(id)).toEqual(next);
    const second = (await open(user)).data as OpenQuestion;
    expect(second.place).toBe(2);
    // Sent again, the first answer changes nothing.
    expect(await answer(id)).toEqual(next);
    expect(await answer(second.question.id)).toEqual(next);
    expect([(await stored(id)).choice, (await stored(second.question.id)).choice]).toEqual([1, 1]);
    expect((await open(user)).data).toMatchObject({ place: 3 });
    await skipToLast(user);
    const { place, question } = (await open(user)).data as OpenQuestion;
    expect(place).toBe(100);
    expect(await submit(user, { question: String(question.id), choice: '0' })).toEqual({ status: 303, location: '/checks' });
  });

  it('tells a user who already gave another answer', async () => {
    const { user, id } = await inCheck();
    await submit(user, { question: String(id), choice: '1' });
    expect(await submit(user, { question: String(id), choice: '0' })).toEqual({ status: 409, data: { message: 'You already answered this question.', isAnswered: true } });
    expect((await stored(id)).choice).toBe(1);
  });

  it('asks for a choice when none was made', async () => {
    const { user, id } = await inCheck();
    expect(await submit(user, { question: String(id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, questionId: id, msg: 'Answer sent without a choice' });
  });

  it.each(['', 'x', '-1', '99'])('refuses the choice "%s", which is not an option', async choice => {
    const { user, id } = await inCheck();
    expect(await submit(user, { question: String(id), choice })).toEqual({ status: 400, message: 'That is not one of the answers' });
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('is not found for another user, before it is shown, or when it is not there', async () => {
    const { user, id } = await inCheck();
    const other = await newUser();
    const notFound = { status: 404, message: 'There is no such question' };
    expect(await submit(other, { question: String(id), choice: '0' })).toEqual(notFound);
    for (const question of [String(id + 1), '0', 'x', '']) expect(await submit(user, { question, choice: '0' })).toEqual(notFound);
    expect(await submit(user, {})).toEqual(notFound);
    expect((await stored(id)).answeredAt).toBeNull();
  });
});
