import { randomUUID } from 'node:crypto';
import { and, eq, isNull, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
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
import { forSome } from '#lib/server/testing/arbitraries.js';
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

const anyExercise = fc.constantFrom('n-back' as const, 'relational' as const);
const anyChoice = fc.integer({ min: 0, max: 2 });
/** A text under which a user has no round or question. */
const noSuchId = fc.oneof(fc.constantFrom('', '0', '99999999999999999999'), fc.integer({ min: 2 ** 30, max: 2 ** 31 }).map(String), fc.string().filter(text => !/^\d+$/.test(text)));
const nothingSent = { place: '', letter: '' };
/** The whole minutes of an exercise that a round or a question of so many seconds counts for. At most five count for one. */
const counted = (seconds: number) => Math.floor(Math.min(seconds, 300) / 60);

describe.each(['n-back', 'relational'] as const)('the %s pages', name => {
  it('are only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    await forSome(fc.record({ id: noSuchId, fields: fc.dictionary(fc.constantFrom('question', 'choice', 'round', 'seed', 'place', 'letter'), fc.string()) }), async ({ id, fields }) => {
      expect(await open(null, name)).toEqual(signIn);
      expect(await openResult(null, name, id)).toEqual(signIn);
      expect(await submit(null, name, fields)).toEqual(signIn);
    });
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
  const endSession = (user: User, hours: number) => web.db.update(trainingSessions).set({ startedAt: sql`now() - make_interval(hours => ${hours})` }).where(eq(trainingSessions.userId, user.id));

  it('can still be sent', async () => {
    await forSome(fc.record({ hours: fc.integer({ min: 16, max: 1000 }), choice: anyChoice }), async ({ hours, choice }) => {
      const [player, thinker] = [await newUser('n-back'), await newUser('relational')];
      const [round, question] = [await roundFor(player), await questionFor(thinker)];
      await Promise.all([endSession(player, hours), endSession(thinker, hours)]);
      expect(await submit(player, 'n-back', { round: String(round.id), seed: String(round.seed), ...nothingSent })).toMatchObject({ status: 303 });
      expect(await submit(thinker, 'relational', { question: String(question.id), choice: String(choice) })).toMatchObject({ status: 303 });
      expect((await openResult(player, 'n-back', String(round.id))).data).toMatchObject({ progress: null });
      expect((await openResult(thinker, 'relational', String(question.id))).data).toMatchObject({ progress: null });
    }, 3);
  });
});

describe('the n-back pages', () => {
  it('take what was pressed and lead to how it went', async () => {
    const some = fc.subarray([0, 1, 2, 3, 4, 5]);
    await forSome(fc.record({ place: some, letter: some, seconds: fc.integer({ min: 0, max: 900 }) }), async ({ place, letter, seconds }) => {
      const user = await newUser('n-back');
      const round = await roundFor(user);
      const { matches } = nBackRound(logs.logger, round.level, round.seed);
      const without = (stream: 'place' | 'letter', missed: number[]) => matches[stream].filter((_, i) => !missed.includes(i)).join(',');
      const fields = { round: String(round.id), seed: String(round.seed), place: without('place', place), letter: without('letter', letter) };
      expect(await openResult(user, 'n-back', String(round.id))).toEqual({ status: 409, message: 'Finish this round first' });
      for (let i = 0; i < 2; i++) expect(await submit(user, 'n-back', fields)).toEqual({ status: 303, location: `/exercise/n-back/${round.id}` });
      await web.db.update(nBackRounds).set({ timeTakenMs: seconds * 1000 }).where(eq(nBackRounds.id, round.id));
      const { data } = await openResult(user, 'n-back', String(round.id));
      expect(data).toMatchObject({ streams: { place: { missed: place.length, extra: 0 }, letter: { missed: letter.length, extra: 0 } }, progress: { done: counted(seconds), total: 10, unit: 'minutes' } });
      const other = fields.letter === '' ? String(round.back) : '';
      expect(await submit(user, 'n-back', { ...fields, letter: other })).toEqual({ status: 409, message: 'You already finished this round' });
    });
  });

  it('tell whether the next round is harder, easier or as hard', async () => {
    const stream = { matches: 6, missed: 0, extra: 0 };
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 16 }), fc.constantFrom(-1, 0, 1), (level, change) => {
        const said = { [-1]: 'The next round is easier.', 0: 'The next round is as hard as this one.', 1: 'The next round is harder.' };
        const text = textOf(RoundResultPage, { data: { id: 1, level, back: 2, streams: { place: stream, letter: stream }, nextLevel: level + change, progress: null } });
        expect(Object.values(said).filter(line => text.includes(line))).toEqual([said[change as keyof typeof said]]);
      })
    );
  });

  it('take nothing that is not a whole round', async () => {
    const user = await newUser('n-back');
    const { id, seed, back, trials } = await roundFor(user);
    const fields = { round: String(id), seed: String(seed), ...nothingSent };
    const refused = { status: 400, message: 'This round did not arrive whole' };
    const noList = fc.oneof(
      fc.string().filter(text => text !== '' && !/^\d+(,\d+)*$/.test(text)),
      fc.integer({ min: 0, max: back - 1 }).map(String),
      fc.integer({ min: trials.length, max: 1000 }).map(String),
      fc.tuple(fc.integer({ min: back, max: trials.length - 1 }), fc.nat(5)).map(([trial, less]) => `${trial},${trial - less}`)
    );
    const broken = fc.oneof(
      fc.record({ place: noList }),
      fc.record({ letter: noList }),
      fc.record({ seed: fc.string().filter(text => !/^\d+$/.test(text)) })
    );
    await forSome(broken, async change => expect(await submit(user, 'n-back', { ...fields, ...change })).toEqual(refused), 30);
    await forSome(fc.constantFrom('seed', 'place', 'letter'), async missing => {
      const partial = Object.fromEntries(Object.entries(fields).filter(([field]) => field !== missing));
      expect(await submit(user, 'n-back', partial)).toEqual(refused);
    });
    await forSome(fc.integer({ min: 1, max: 1000 }), async off => expect(await submit(user, 'n-back', { ...fields, seed: String(seed + off) })).toEqual({ status: 409, message: 'This round was started again in another tab' }));
    expect((await roundFor(user)).id).toBe(id);
  });

  it('don’t find the round of another user, or one that is not there', async () => {
    const [user, other] = [await newUser('n-back'), await newUser('n-back')];
    const { id, seed } = await roundFor(other);
    const missing = { status: 404, message: 'There is no such round' };
    await forSome(fc.oneof(fc.constant(String(id)), noSuchId), async round => {
      expect(await submit(user, 'n-back', { round, seed: String(seed), ...nothingSent })).toEqual(missing);
      expect(await openResult(user, 'n-back', round)).toEqual(missing);
    }, 20);
    expect(await web.db.$count(nBackRounds, and(eq(nBackRounds.id, id), isNull(nBackRounds.answeredAt)))).toBe(1);
  });
});

describe('the relational pages', () => {
  it('take an answer and lead to its explanation', async () => {
    await forSome(fc.record({ choices: fc.shuffledSubarray([0, 1, 2], { minLength: 2, maxLength: 2 }), seconds: fc.integer({ min: 0, max: 900 }) }), async ({ choices: [choice, other], seconds }) => {
      const user = await newUser('relational');
      const { id, premises } = await questionFor(user);
      expect(await submit(user, 'relational', { question: String(id) })).toEqual({ status: 400, data: { message: 'Choose an answer first.' } });
      expect(await openResult(user, 'relational', String(id))).toEqual({ status: 409, message: 'Answer this question first' });
      for (let i = 0; i < 2; i++) expect(await submit(user, 'relational', { question: String(id), choice: String(choice) })).toEqual({ status: 303, location: `/exercise/relational/${id}` });
      await web.db.update(relationalQuestions).set({ timeTakenMs: seconds * 1000 }).where(eq(relationalQuestions.id, id));
      expect((await openResult(user, 'relational', String(id))).data).toMatchObject({ id, premises, choice, progress: { done: counted(seconds), total: 10, unit: 'minutes' } });
      const again = await submit(user, 'relational', { question: String(id), choice: String(other) });
      expect(again).toEqual({ status: 409, data: { message: 'You already answered this question.', answered: id } });
      for (const shown of [user, await newUser()]) expect(textOf(QuestionPage, { data: (await open(shown, 'relational')).data, form: again.data })).toContain('You already answered this question. See your answer');
    }, 3);
  });

  it('don’t find the question of another user, or one that is not there', async () => {
    const [user, other] = [await newUser('relational'), await newUser('relational')];
    const { id } = await questionFor(other);
    const missing = { status: 404, message: 'There is no such question' };
    await forSome(fc.record({ question: fc.oneof(fc.constant(String(id)), noSuchId), choice: anyChoice }), async ({ question, choice }) => {
      expect(await submit(user, 'relational', { question, choice: String(choice) })).toEqual(missing);
      expect(await openResult(user, 'relational', question)).toEqual(missing);
    }, 20);
    expect(await web.db.$count(relationalQuestions, and(eq(relationalQuestions.id, id), isNull(relationalQuestions.answeredAt)))).toBe(1);
  });
});
