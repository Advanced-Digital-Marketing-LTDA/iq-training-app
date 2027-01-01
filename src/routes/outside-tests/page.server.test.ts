import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import * as fc from 'fast-check';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { OUTSIDE_TEST_LABELS, OUTSIDE_TESTS } from '#lib/outside-tests/tests.js';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { outsideTests, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { forSome } from '#lib/server/testing/arbitraries.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions, load } from './+page.server.js';
import OutsideTestsPage from './+page.svelte';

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

const PATH = '/outside-tests';
const eventFor = (user: User | null, request: Request) => requestEvent(request, PATH, localsFor(logs.logger, 'request', user));
const open = (user: User | null) => outcomeOf(() => load(eventFor(user, new Request(`https://a.example${PATH}`)) as unknown as Parameters<typeof load>[0]));
const send = (user: User | null, action: keyof typeof actions, fields: Record<string, string>) =>
  outcomeOf(() => actions[action](eventFor(user, formPost(`https://a.example${PATH}?/${action}`, fields)) as Parameters<(typeof actions)['save']>[0]));
const stored = (user: User) => web.db.select().from(outsideTests).where(eq(outsideTests.userId, user.id));

/** A result as the form sends it. */
const anyResult = fc.record({
  test: fc.constantFrom(...OUTSIDE_TESTS),
  day: fc.date({ min: new Date('1950-01-01'), max: new Date('2025-12-31'), noInvalidDate: true }).map(date => date.toISOString().slice(0, 10)),
  score: fc.integer({ min: 40, max: 160 }).map(String)
});
const saidDay = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

describe('the page for outside tests', () => {
  it('is only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    await forSome(anyResult, async result => {
      expect(await open(null)).toEqual(signIn);
      expect(await send(null, 'save', result)).toEqual(signIn);
      expect(await send(null, 'remove', result)).toEqual(signIn);
    });
  });

  it('stores a result for the user who is signed in, whoever the form names, and never tells the score', async () => {
    const other = await newUser();
    await forSome(anyResult, async result => {
      const user = await newUser();
      expect(await send(user, 'save', { ...result, userId: other.id, user_id: other.id })).toEqual({ data: { done: 'Saved.' } });
      expect(await stored(user)).toMatchObject([{ test: result.test, takenOn: result.day, score: Number(result.score) }]);
      const { data } = await open(user);
      expect(data).toStrictEqual({ results: [{ test: result.test, takenOn: result.day }] });
      const { body } = render(OutsideTestsPage, { props: { data: { ...(data as object), email: 'a@example.com' }, form: null, params: {} } as never });
      expect(body).toContain(`${OUTSIDE_TEST_LABELS[result.test]}, ${saidDay.format(new Date(result.day))}`);
    });
    expect(await stored(other)).toEqual([]);
    expect(await open(other)).toEqual({ data: { results: [] } });
  });

  it('refuses a result that is not whole, and says why', async () => {
    const user = await newUser();
    const broken = fc.oneof(
      fc.record({ test: fc.string().filter(test => !(OUTSIDE_TESTS as string[]).includes(test)) }),
      fc.record({ day: fc.string().filter(day => !/^\d{4}-\d\d-\d\d$/.test(day)) }),
      fc.record({ score: fc.oneof(fc.integer({ max: 39 }).map(String), fc.integer({ min: 201 }).map(String)) })
    );
    await forSome(fc.tuple(anyResult, broken), async ([result, change]) => {
      expect(await send(user, 'save', { ...result, ...change })).toEqual({ status: 400, data: { message: expect.any(String) } });
    }, 30);
    expect(await stored(user)).toEqual([]);
  });

  it('removes a result of the user, and does not tell of one of another user', async () => {
    const other = await newUser();
    await forSome(fc.record({ result: anyResult, missing: fc.constantFrom('test', 'day') }), async ({ result, missing }) => {
      const user = await newUser();
      await send(user, 'save', result);
      const notThere = { status: 404, message: 'There is no such result' };
      expect(await send(other, 'remove', result)).toEqual(notThere);
      expect(await send(user, 'remove', Object.fromEntries(Object.entries(result).filter(([name]) => name !== missing)))).toEqual(notThere);
      expect(await stored(user)).toHaveLength(1);
      expect(await send(user, 'remove', result)).toEqual({ data: { done: 'Removed.' } });
      expect(await stored(user)).toEqual([]);
    });
  });
});
