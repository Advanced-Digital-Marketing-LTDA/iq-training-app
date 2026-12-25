import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { nBackRounds, relationalQuestions, trainingSessions, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { nBackRound } from '#lib/server/experimental/n-back.js';
import type { ShownRelational } from '#lib/server/experimental/questions.js';
import type { Exercise } from '#lib/server/experimental/rotation.js';
import type { ShownRound } from '#lib/server/experimental/rounds.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions as nBackActions, load as loadRound } from './n-back/+page.server.js';
import RoundPage from './n-back/+page.svelte';
import { load as loadRoundResult } from './n-back/[id]/+page.server.js';
import RoundResultPage from './n-back/[id]/+page.svelte';
import { actions as relationalActions, load as loadQuestion } from './relational/+page.server.js';
import QuestionPage from './relational/+page.svelte';
import { load as loadQuestionResult } from './relational/[id]/+page.server.js';

const logs = captureLogs();
let web: Connection;
beforeAll(async () => {
  web = await connectWebDatabase(inject('databaseUrl'), logs.logger);
});
afterAll(() => web.pool.end());

const PAGES = {
  'n-back': { load: loadRound, loadResult: loadRoundResult, submit: nBackActions.default, page: RoundPage },
  relational: { load: loadQuestion, loadResult: loadQuestionResult, submit: relationalActions.default, page: QuestionPage }
} as const;
type Load = (event: unknown) => unknown;

/** A user in the middle of a session with this exercise, or without one. */
async function newUser(exercise?: Exercise): Promise<User> {
  const email = `${randomUUID()}@example.com`;
  const [row] = await web.db.insert(users).values({ email }).returning();
  if (exercise) await web.db.insert(trainingSessions).values({ userId: row!.id, exercise, startedAt: sql`now() - interval '1 hour'` });
  return { id: row!.id, email };
}

const eventFor = (user: User | null, request: Request, params = {}) => requestEvent(request, new URL(request.url).pathname, localsFor(logs.logger, 'request', user), undefined, params);
const addressOf = (name: Exercise) => `https://a.example/exercise/${name}`;
const open = (user: User | null, name: Exercise) => outcomeOf(() => (PAGES[name].load as Load)(eventFor(user, new Request(addressOf(name)))));
const openResult = (user: User | null, name: Exercise, id: string) => outcomeOf(() => (PAGES[name].loadResult as Load)(eventFor(user, new Request(`${addressOf(name)}/${id}`), { id })));
const submit = (user: User | null, name: Exercise, fields: Record<string, string>) => outcomeOf(() => (PAGES[name].submit as Load)(eventFor(user, formPost(addressOf(name), fields))));

const roundFor = async (user: User) => ((await open(user, 'n-back')).data as { round: ShownRound }).round;
const questionFor = async (user: User) => ((await open(user, 'relational')).data as { question: ShownRelational }).question;

const textOf = (page: unknown, props: object) =>
  render(page as typeof RoundPage, { props: { form: null, params: {}, ...props } as never }).body.replace(/<!--.*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe.each(['n-back', 'relational'] as const)('the %s pages', name => {
  it('are only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    expect(await open(null, name)).toEqual(signIn);
    expect(await openResult(null, name, '1')).toEqual(signIn);
    expect(await submit(null, name, { question: '1', choice: '0' })).toEqual(signIn);
  });

  it('give nothing to do when it is not the turn of the exercise', async () => {
    const other = name === 'n-back' ? 'relational' : 'n-back';
    for (const user of [await newUser(), await newUser(other)]) {
      const { data } = await open(user, name);
      expect(Object.values(data as object)).toEqual([null]);
      expect(textOf(PAGES[name].page, { data })).toContain('is not up now');
      expect(await web.db.$count(nBackRounds, eq(nBackRounds.userId, user.id))).toBe(0);
      expect(await web.db.$count(relationalQuestions, eq(relationalQuestions.userId, user.id))).toBe(0);
    }
  });
});

describe('an exercise that was on the screen when the session ended', () => {
  const endSession = (user: User) => web.db.update(trainingSessions).set({ startedAt: sql`now() - interval '16 hours'` }).where(eq(trainingSessions.userId, user.id));

  it('can still be sent', async () => {
    const [player, thinker] = [await newUser('n-back'), await newUser('relational')];
    const [round, question] = [await roundFor(player), await questionFor(thinker)];
    await Promise.all([endSession(player), endSession(thinker)]);
    expect(await submit(player, 'n-back', { round: String(round.id), seed: String(round.seed), place: '', letter: '' })).toMatchObject({ status: 303 });
    expect(await submit(thinker, 'relational', { question: String(question.id), choice: '0' })).toMatchObject({ status: 303 });
    expect((await openResult(player, 'n-back', String(round.id))).data).toMatchObject({ progress: null });
    expect((await openResult(thinker, 'relational', String(question.id))).data).toMatchObject({ progress: null });
  });
});

describe('the n-back pages', () => {
  it('take what was pressed and lead to how it went', async () => {
    const user = await newUser('n-back');
    const round = await roundFor(user);
    const { matches } = nBackRound(logs.logger, round.level, round.seed);
    const fields = { round: String(round.id), seed: String(round.seed), place: matches.place.join(','), letter: '' };
    expect(await openResult(user, 'n-back', String(round.id))).toEqual({ status: 409, message: 'Finish this round first' });
    for (let i = 0; i < 2; i++) expect(await submit(user, 'n-back', fields)).toEqual({ status: 303, location: `/exercise/n-back/${round.id}` });
    await web.db.update(nBackRounds).set({ timeTakenMs: 130_000 }).where(eq(nBackRounds.id, round.id));
    const { data } = await openResult(user, 'n-back', String(round.id));
    expect(data).toMatchObject({ streams: { place: { missed: 0 }, letter: { missed: 6 } }, nextLevel: 1, progress: { done: 2, total: 10, unit: 'minutes' } });
    expect(await submit(user, 'n-back', { ...fields, letter: '4' })).toEqual({ status: 409, message: 'You already finished this round' });
  });

  it.each([
    [3, 'The next round is harder.'],
    [2, 'The next round is as hard as this one.'],
    [1, 'The next round is easier.']
  ])('tell that level %i comes after level 2', (nextLevel, said) => {
    const stream = { matches: 6, missed: 0, extra: 0 };
    expect(textOf(RoundResultPage, { data: { id: 1, level: 2, back: 2, streams: { place: stream, letter: stream }, nextLevel, progress: null } })).toContain(said);
  });

  it('take nothing that is not a whole round', async () => {
    const user = await newUser('n-back');
    const { id, seed } = await roundFor(user);
    const fields = { round: String(id), seed: String(seed), place: '', letter: '' };
    const { letter: _, ...partial } = fields;
    const refused = { status: 400, message: 'This round did not arrive whole' };
    for (const broken of [partial, { ...fields, place: 'x' }, { ...fields, place: '2,,3' }, { ...fields, letter: '1' }]) expect(await submit(user, 'n-back', broken)).toEqual(refused);
    for (const other of ['', 'x']) expect(await submit(user, 'n-back', { ...fields, seed: other })).toEqual(refused);
    expect(await submit(user, 'n-back', { ...fields, seed: String(seed + 1) })).toEqual({ status: 409, message: 'This round was started again in another tab' });
    expect((await roundFor(user)).id).toBe(id);
  });

  it('don’t find the round of another user, or one that is not there', async () => {
    const [user, other] = [await newUser('n-back'), await newUser('n-back')];
    const { id, seed } = await roundFor(other);
    const missing = { status: 404, message: 'There is no such round' };
    for (const round of [String(id), '0', 'x', '99999999999999999999']) {
      expect(await submit(user, 'n-back', { round, seed: String(seed), place: '', letter: '' })).toEqual(missing);
      expect(await openResult(user, 'n-back', round)).toEqual(missing);
    }
  });
});

describe('the relational pages', () => {
  it('take an answer and lead to its explanation', async () => {
    const user = await newUser('relational');
    const { id, premises } = await questionFor(user);
    expect(await submit(user, 'relational', { question: String(id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
    expect(await openResult(user, 'relational', String(id))).toEqual({ status: 409, message: 'Answer this question first' });
    for (let i = 0; i < 2; i++) expect(await submit(user, 'relational', { question: String(id), choice: '1' })).toEqual({ status: 303, location: `/exercise/relational/${id}` });
    expect((await openResult(user, 'relational', String(id))).data).toMatchObject({ id, premises, choice: 1, progress: { done: 0, total: 10, unit: 'minutes' } });
    const again = await submit(user, 'relational', { question: String(id), choice: '0' });
    expect(again).toEqual({ status: 409, data: { message: 'You already answered this question.', answered: id } });
    for (const shown of [user, await newUser()]) expect(textOf(QuestionPage, { data: (await open(shown, 'relational')).data, form: again.data })).toContain('You already answered this question. See your answer');
  });

  it('don’t find the question of another user, or one that is not there', async () => {
    const [user, other] = [await newUser('relational'), await newUser('relational')];
    const { id } = await questionFor(other);
    const missing = { status: 404, message: 'There is no such question' };
    for (const question of [String(id), '0', 'x']) {
      expect(await submit(user, 'relational', { question, choice: '0' })).toEqual(missing);
      expect(await openResult(user, 'relational', question)).toEqual(missing);
    }
  });
});
