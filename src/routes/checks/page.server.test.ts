import type { Points } from '#lib/server/checks/score.js';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
import { randomUUID } from 'node:crypto';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import { sayRange, signed } from '#lib/checks/words.js';
import type { OpenQuestion, Overview } from '#lib/server/checks/checks.js';
import type { Connection } from '#lib/server/db/client.js';
import { checkQuestions, checks, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { forSome } from '#lib/server/testing/arbitraries.js';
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

const anyPick = fc.nat(100);
/** One of the answers that a question has. */
const choiceOf = ({ question }: OpenQuestion, pick: number) => String(pick % question.options.length);
const digits = /^\d+$/;

describe('a visitor who is not signed in', () => {
  it('is sent to sign in, whatever they ask for', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    await forSome(fc.dictionary(fc.constantFrom('question', 'choice', 'userId'), fc.string()), async fields => {
      expect(await overview(null)).toEqual(signIn);
      expect(await start(null)).toEqual(signIn);
      expect(await open(null)).toEqual(signIn);
      expect(await submit(null, fields as Record<string, string>)).toEqual(signIn);
    });
  });
});

describe('the checks page', () => {
  it('starts the first check once, and goes on with it', async () => {
    await forSome(fc.integer({ min: 2, max: 4 }), async starts => {
      const user = await newUser();
      expect(await overview(user)).toEqual({ data: { open: null, next: { count: 100, opensInDays: 0 }, isExtended: false, trend: null } });
      for (let i = 0; i < starts; i++) expect(await start(user)).toEqual({ status: 303, location: '/checks/question' });
      expect(await overview(user)).toEqual({ data: { open: { done: 0, count: 100 }, next: null, isExtended: false, trend: null } });
      expect(await web.db.$count(checks, eq(checks.userId, user.id))).toBe(1);
    }, 3);
  });

  it('refuses to start a check that is not due', async () => {
    const { user } = await inCheck();
    await skipToLast(user);
    const { question } = (await open(user)).data as OpenQuestion;
    await submit(user, { question: String(question.id), choice: '0' });
    await forSome(fc.integer({ min: 0, max: 6 }), async days => {
      await web.db.update(checks).set({ startedAt: sql`now() - make_interval(days => ${days})` }).where(eq(checks.userId, user.id));
      expect(await start(user)).toEqual({ status: 409, message: 'There is no check to start now' });
    });
  });
});

const pageWith = (data: Overview) => render(ChecksPage, { props: { data: { ...data, email: 'a@example.com' }, form: null, params: {} } }).body;

describe('the words of the checks page', () => {
  it('tell how long the next check is', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 500 }), count => {
        expect(pageWith({ open: null, next: { count, opensInDays: 0 }, isExtended: false, trend: null })).toContain(`${count} questions`);
      })
    );
  });
});

describe('the end of the program on the checks page', () => {
  const ends = 'Your gain is clear, so';
  const last = 'That was the last check';
  const goesOn = 'You are past week 12';

  it('ends with a clear gain or without one, or goes on', async () => {
    const anyGain = fc.record({ points: fc.integer({ min: -50, max: 50 }), reach: fc.integer({ min: 1, max: 30 }) }).map(({ points, reach }): Points => ({ points, low: points - reach, high: points + reach }));
    await fc.assert(
      fc.property(anyGain, fc.boolean(), (gain, isExtended) => {
        const next = isExtended ? { count: 20, opensInDays: 3 } : null;
        const trend = { gain, checks: [{ week: 0, points: 0, low: -5, high: 5 }, { week: 12, ...gain }] };
        const text = pageWith({ open: null, next, isExtended, trend });
        expect([ends, last, goesOn].filter(line => text.includes(line))).toEqual([isExtended ? goesOn : gain.low > 0 ? ends : last]);
      })
    );
  });
});

describe('the score on the checks page', () => {
  it('has a trend only from the second check on', async () => {
    await forSome(fc.record({ days: fc.integer({ min: 7, max: 60 }), pick: anyPick }), async ({ days, pick }) => {
      const { user } = await inCheck();
      const finish = async () => {
        await skipToLast(user);
        const asked = (await open(user)).data as OpenQuestion;
        await submit(user, { question: String(asked.question.id), choice: choiceOf(asked, pick) });
        const data = (await overview(user)).data as Overview;
        return { trend: data.trend!, html: pageWith(data) };
      };
      const first = await finish();
      expect(first.html).not.toContain('Trend since');
      await web.db.update(checks).set({ startedAt: sql`${checks.startedAt} - make_interval(days => ${days})` }).where(eq(checks.userId, user.id));
      await start(user);
      const { trend, html } = await finish();
      expect(html).toContain(`<strong>${signed(trend.gain!.points)} points</strong>, with a range of ${sayRange(trend.gain!)}`);
      expect(html).toContain('class="trend');
    }, 2);
  });
});

describe('the question of a check', () => {
  it('leads back to the checks when none is open', async () => {
    expect(await open(await newUser())).toEqual({ status: 303, location: '/checks' });
  });

  it('is followed by the next one, whatever is answered and how often, and the last one by the checks', async () => {
    await forSome(fc.array(fc.record({ pick: anyPick, times: fc.integer({ min: 1, max: 2 }) }), { minLength: 1, maxLength: 3 }), async answers => {
      const { user } = await inCheck();
      const next = { status: 303, location: '/checks/question' };
      for (const [i, { pick, times }] of answers.entries()) {
        const asked = (await open(user)).data as OpenQuestion;
        const { place, question } = asked;
        const choice = choiceOf(asked, pick);
        expect(place).toBe(i + 1);
        for (let sent = 0; sent < times; sent++) expect(await submit(user, { question: String(question.id), choice })).toEqual(next);
        expect((await stored(question.id)).choice).toBe(Number(choice));
      }
      await skipToLast(user);
      const { place, question } = (await open(user)).data as OpenQuestion;
      expect(place).toBe(100);
      expect(await submit(user, { question: String(question.id), choice: '0' })).toEqual({ status: 303, location: '/checks' });
    }, 3);
  });

  it('tells a user who already gave another answer', async () => {
    await forSome(fc.record({ pick: anyPick, further: fc.integer({ min: 1, max: 2 }) }), async ({ pick, further }) => {
      const { user, id } = await inCheck();
      const asked = (await open(user)).data as OpenQuestion;
      const [choice, other] = [choiceOf(asked, pick), choiceOf(asked, (pick % asked.question.options.length) + further)];
      await submit(user, { question: String(id), choice });
      expect(await submit(user, { question: String(id), choice: other })).toEqual({ status: 409, data: { message: 'You already answered this question.', isAnswered: true } });
      expect((await stored(id)).choice).toBe(Number(choice));
    }, 3);
  });

  it('asks for a choice when none was made, and refuses one that is not an option', async () => {
    const { user, id } = await inCheck();
    await forSome(fc.dictionary(fc.string().filter(name => name !== 'choice' && name !== 'question'), fc.string()), async more => {
      expect(await submit(user, { ...more, question: String(id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
      expect(logs.lines().at(-1)).toMatchObject({ level: 40, questionId: id, msg: 'Answer sent without a choice' });
    });
    const notAnOption = fc.oneof(fc.integer({ min: 10 }).map(String), fc.integer({ max: -1 }).map(String), fc.string().filter(text => !digits.test(text)));
    await forSome(notAnOption, async choice => expect(await submit(user, { question: String(id), choice })).toEqual({ status: 400, message: 'That is not one of the answers' }), 20);
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('is not found for another user, before it is shown, or when it is not there', async () => {
    const { user, id } = await inCheck();
    const other = await newUser();
    const notFound = { status: 404, message: 'There is no such question' };
    const noSuchId = fc.oneof(fc.constantFrom('', '0'), fc.integer({ min: id + 1, max: id + 1000 }).map(String), fc.string().filter(text => !digits.test(text)));
    await forSome(fc.record({ question: noSuchId, choice: fc.nat(2).map(String) }), async fields => {
      expect(await submit(user, fields)).toEqual(notFound);
      expect(await submit(other, { question: String(id), choice: fields.choice })).toEqual(notFound);
    }, 20);
    expect(await submit(user, {})).toEqual(notFound);
    expect((await stored(id)).answeredAt).toBeNull();
  });
});
