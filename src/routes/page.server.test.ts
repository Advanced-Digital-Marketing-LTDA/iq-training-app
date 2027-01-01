import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { nBackRounds, practiceQuestions, relationalQuestions, trainingSessions, users, vocabularyCards } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import type { Exercise } from '#lib/server/experimental/rotation.js';
import type { Today } from '#lib/server/planner/session.js';
import { answerQuestion, currentQuestion } from '#lib/server/practice/practice.js';
import { answerCard, currentCard } from '#lib/server/vocabulary/reviews.js';
import { checkTaker } from '#lib/server/testing/checks.js';
import { forSome } from '#lib/server/testing/arbitraries.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions, load } from './+page.server.js';
import HomePage from './+page.svelte';
import { actions as practiceActions } from './practice/+page.server.js';
import { load as loadAnswered } from './practice/[id]/+page.server.js';

const logs = captureLogs();
let web: Connection;
let taker: ReturnType<typeof checkTaker>;
beforeAll(async () => {
  web = await connectWebDatabase(inject('databaseUrl'), logs.logger);
  taker = checkTaker(web.db, logs.logger);
});
afterAll(() => web.pool.end());

async function newUser(isReady = true): Promise<User> {
  const email = `${randomUUID()}@example.com`;
  const [row] = await web.db.insert(users).values({ email }).returning();
  if (isReady) await taker.takeCheck(row!.id);
  return { id: row!.id, email };
}

const locals = (user: User | null) => localsFor(logs.logger, 'request', user);
const visit = (user: User | null) => outcomeOf(() => load(requestEvent(new Request('https://a.example/'), '/', locals(user)) as unknown as Parameters<typeof load>[0]));
const start = (user: User | null, fields: Record<string, string> = {}) => outcomeOf(() => actions.default(requestEvent(formPost('https://a.example/', fields), '/', locals(user)) as Parameters<typeof actions.default>[0]));
const pageOf = async (user: User) => (await visit(user)).data as { today: Today; check: string | null };

describe('the home page', () => {
  it('has nothing of anyone for a visitor who is not signed in, whatever they send', async () => {
    await forSome(fc.dictionary(fc.constantFrom('userId', 'user', 'email'), fc.uuid()), async fields => {
      expect(await visit(null)).toEqual({ data: { today: null, check: null } });
      expect(await start(null, fields as Record<string, string>)).toEqual({ status: 303, location: '/sign-in' });
    });
  });

  it('starts a session of the user alone, once their first check is finished', async () => {
    const other = await newUser();
    await forSome(fc.boolean(), async namesAnother => {
      const user = await newUser();
      expect((await pageOf(user)).today).toMatchObject({ isReady: true, hasSession: false });
      expect(await start(user, namesAnother ? { userId: other.id } : {})).toEqual({ status: 303, location: '/' });
      expect((await pageOf(user)).today).toMatchObject({ hasSession: true, isDone: false });
      expect((await pageOf(other)).today).toMatchObject({ hasSession: false });
    }, 3);
    expect(await start(await newUser(false))).toEqual({ status: 409, message: 'Take your first check before you train' });
  });

  it('tells which check there is to take now', async () => {
    await forSome(fc.record({ sooner: fc.integer({ min: 0, max: 6 }), later: fc.integer({ min: 7, max: 60 }) }), async ({ sooner, later }) => {
      const user = await newUser(false);
      const checkOf = async () => (await pageOf(user)).check;
      expect(await checkOf()).toBe('due');
      await taker.takeCheck(user.id);
      await taker.daysPass(user.id, sooner);
      expect(await checkOf()).toBeNull();
      await taker.daysPass(user.id, later - sooner);
      expect(await checkOf()).toBe('due');
      await taker.startOnly(user.id);
      expect(await checkOf()).toBe('open');
    }, 3);
  });
});

describe('a session that is done', () => {
  it('can’t be started again on the page', async () => {
    const user = await newUser();
    const html = async () => render(HomePage, { props: { data: { ...(await pageOf(user)), email: user.email } as never, form: undefined as never, params: {} } }).body;
    expect(await html()).toContain('<form');
    await start(user);
    for (let i = 0; i < 8; i++) await answerQuestion(web.db, logs.logger, user.id, (await currentQuestion(web.db, logs.logger, user.id, 'chain')).id, 0, 'chain');
    for (let i = 0; i < 2; i++) await answerCard(web.db, logs.logger, user.id, (await currentCard(web.db, logs.logger, user.id)).card!.id, 0);
    await web.db.update(vocabularyCards).set({ timeTakenMs: 150_000 }).where(eq(vocabularyCards.userId, user.id));
    for (let i = 0; i < 3; i++) {
      expect(await html()).not.toContain('Done for today');
      const { id } = await currentQuestion(web.db, logs.logger, user.id);
      await answerQuestion(web.db, logs.logger, user.id, id, 0);
      await web.db.update(practiceQuestions).set({ timeTakenMs: 300_000 }).where(eq(practiceQuestions.id, id));
    }
    expect(await html()).not.toContain('Done for today');
    const { exercise } = (await pageOf(user)).today as { exercise: Exercise };
    expect(await html()).toContain(`href="/exercise/${exercise}"`);
    const done = { userId: user.id, level: 1, seed: 0, timeTakenMs: 300_000, answeredAt: sql`now()` };
    for (let i = 0; i < 2; i++) {
      if (exercise === 'n-back') await web.db.insert(nBackRounds).values({ ...done, placePresses: [], letterPresses: [], placeMistakes: 0, letterMistakes: 0 });
      else await web.db.insert(relationalQuestions).values({ ...done, step: 0, choice: 0, isRight: true });
    }
    expect(await html()).toContain('Done for today');
    expect(await html()).not.toContain('<form');
  });
});

describe('the explanation of an answer', () => {
  it('tells how much of the mixed problems of the session is done, and nothing without a session', async () => {
    const seconds = fc.integer({ min: 1, max: 600 });
    await forSome(fc.record({ before: seconds, during: fc.array(seconds, { minLength: 1, maxLength: 3 }), choice: fc.nat(3) }), async ({ before, during, choice }) => {
      const user = await newUser();
      const answer = async (took: number) => {
        const { id } = await currentQuestion(web.db, logs.logger, user.id);
        const event = requestEvent(formPost('https://a.example/practice', { question: String(id), choice: String(choice) }), '/practice', locals(user));
        expect(await outcomeOf(() => practiceActions.default(event as Parameters<typeof practiceActions.default>[0]))).toMatchObject({ location: `/practice/${id}` });
        await web.db.update(practiceQuestions).set({ timeTakenMs: took * 1000 }).where(eq(practiceQuestions.id, id));
        const read = requestEvent(new Request(`https://a.example/practice/${id}`), '/practice/[id]', locals(user), undefined, { id: String(id) });
        return (await outcomeOf(() => loadAnswered(read as unknown as Parameters<typeof loadAnswered>[0]))).data;
      };
      expect(await answer(before)).toMatchObject({ progress: null });
      await start(user);
      let spent = 0;
      for (const took of during) {
        // At most five minutes count for one problem.
        spent += Math.min(took, 300);
        expect(await answer(took)).toMatchObject({ progress: { done: Math.min(15, Math.floor(spent / 60)), total: 15, unit: 'minutes' } });
      }
      await web.db.update(trainingSessions).set({ startedAt: sql`now() - interval '1 day'` }).where(eq(trainingSessions.userId, user.id));
      expect(await answer(before)).toMatchObject({ progress: null });
    }, 3);
  });
});
