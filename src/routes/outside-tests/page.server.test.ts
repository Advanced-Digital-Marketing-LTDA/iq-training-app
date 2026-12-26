import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { User } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { outsideTests, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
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
const RESULT = { test: 'wais-5', day: '2026-03-01', score: '137' };
const eventFor = (user: User | null, request: Request) => requestEvent(request, PATH, localsFor(logs.logger, 'request', user));
const open = (user: User | null) => outcomeOf(() => load(eventFor(user, new Request(`https://a.example${PATH}`)) as unknown as Parameters<typeof load>[0]));
const send = (user: User | null, action: keyof typeof actions, fields: Record<string, string>) =>
  outcomeOf(() => actions[action](eventFor(user, formPost(`https://a.example${PATH}?/${action}`, fields)) as Parameters<(typeof actions)['save']>[0]));
const stored = (user: User) => web.db.select().from(outsideTests).where(eq(outsideTests.userId, user.id));

describe('the page for outside tests', () => {
  it('is only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    expect(await open(null)).toEqual(signIn);
    expect(await send(null, 'save', RESULT)).toEqual(signIn);
    expect(await send(null, 'remove', RESULT)).toEqual(signIn);
  });

  it('stores a result for the user who is signed in, whoever the form names, and never shows the score', async () => {
    const [user, other] = [await newUser(), await newUser()];
    expect(await send(user, 'save', { ...RESULT, userId: other.id, user_id: other.id })).toEqual({ data: { done: 'Saved.' } });
    expect(await stored(user)).toMatchObject([{ test: 'wais-5', takenOn: '2026-03-01', score: 137 }]);
    expect(await stored(other)).toEqual([]);
    const { data } = await open(user);
    expect(data).toEqual({ results: [{ test: 'wais-5', takenOn: '2026-03-01' }] });
    const { body } = render(OutsideTestsPage, { props: { data: { ...(data as object), email: user.email }, form: null, params: {} } as never });
    expect(body).toContain('WAIS-5, Mar 1, 2026');
    expect(body).not.toContain('137');
    expect(await open(other)).toEqual({ data: { results: [] } });
  });

  it('refuses a result that is not whole, and says why', async () => {
    const user = await newUser();
    expect(await send(user, 'save', { ...RESULT, test: '' })).toEqual({ status: 400, data: { message: 'Pick a test from the list.' } });
    expect(await stored(user)).toEqual([]);
  });

  it('removes a result of the user, and does not tell of one of another user', async () => {
    const [user, other] = [await newUser(), await newUser()];
    await send(user, 'save', RESULT);
    const missing = { status: 404, message: 'There is no such result' };
    expect(await send(other, 'remove', RESULT)).toEqual(missing);
    expect(await send(other, 'remove', { test: 'wais-5' })).toEqual(missing);
    expect(await stored(user)).toHaveLength(1);
    expect(await send(user, 'remove', RESULT)).toEqual({ data: { done: 'Removed.' } });
    expect(await stored(user)).toEqual([]);
  });
});
