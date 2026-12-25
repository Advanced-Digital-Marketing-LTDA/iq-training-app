import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { appConnection } from '../testing/database.js';
import { captureLogs } from '../testing/log-capture.js';
import { localsFor, outcomeOf, requestEvent } from '../testing/request-event.js';
import { choosePassword, invite } from './invites.js';
import { createSessionHandle, keepSignedIn, requireUser, SESSION_COOKIE } from './request.js';
import { endSession } from './sessions.js';

const { pool, db, logs } = appConnection();
afterAll(() => pool.end());

async function newSession() {
  const email = `${randomUUID()}@example.com`;
  const link = new URL(await invite(db, logs.logger, 'https://a.example', email));
  return { email, session: (await choosePassword(db, logs.logger, link.searchParams.get('token')!, 'a long enough password'))! };
}

/** Sends a request with this cookie through the hook. */
async function visit(cookie: string | undefined, page = new Response('page', { headers: { 'cache-control': 'public' } })) {
  const capture = captureLogs();
  const event = requestEvent(new Request('https://a.example/practice'), '/practice', localsFor(capture.logger));
  if (cookie !== undefined) event.cookies.set(SESSION_COOKIE, cookie, {});
  const response = await createSessionHandle(() => db)({ event, resolve: async () => page });
  return { event, response, lines: capture.lines };
}

describe('the session hook', () => {
  it('names the signed-in user on the request and in its log lines, and keeps the page out of caches', async () => {
    const { email, session } = await newSession();
    const { event, response, lines } = await visit(session.token);
    expect(event.locals.user).toMatchObject({ email });
    event.locals.log.debug('Something happened');
    expect(lines().at(-1)).toMatchObject({ userId: event.locals.user!.id, requestId: event.locals.requestId });
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('keeps a passed-through response, whose headers can’t be changed, out of caches', async () => {
    const { session } = await newSession();
    const { response } = await visit(session.token, Response.redirect('https://a.example/elsewhere', 303));
    expect([response.status, response.headers.get('location'), response.headers.get('cache-control')]).toEqual([303, 'https://a.example/elsewhere', 'private, no-store']);
  });

  it('lets a visitor without a session through as nobody', async () => {
    const { event, response } = await visit(undefined);
    expect(event.locals.user).toBeNull();
    expect(response.headers.get('cache-control')).toBe('public');
  });

  it('does not open the database for a visitor without a cookie', async () => {
    const event = requestEvent(new Request('https://a.example/'), '/', localsFor(logs.logger));
    const handle = createSessionHandle(() => {
      throw new Error('opened the database');
    });
    expect(await (await handle({ event, resolve: async () => new Response('page') })).text()).toBe('page');
  });

  it('removes the cookie of a session that has ended', async () => {
    const { session } = await newSession();
    await endSession(db, logs.logger, session.token);
    const { event, lines } = await visit(session.token);
    expect(event.locals.user).toBeNull();
    expect(event.cookies.get(SESSION_COOKIE)).toBeUndefined();
    expect(lines().at(-1)).toMatchObject({ level: 20, msg: 'Session has ended' });
  });
});

describe('the session cookie', () => {
  it.each([
    ['https://a.example/', true],
    ['http://127.0.0.1:4330/', false]
  ])('set from %s is out of reach of scripts and other sites, and only sent encrypted: %s', (url, secure) => {
    const event = requestEvent(new Request(url), '/', localsFor(logs.logger));
    const expiresAt = new Date('2027-01-01T00:00:00Z');
    keepSignedIn(event, { token: 'the-token', expiresAt });
    expect(event.cookies.get(SESSION_COOKIE)).toBe('the-token');
    expect(event.cookies.options.get(SESSION_COOKIE)).toEqual({ path: '/', httpOnly: true, sameSite: 'lax', secure, expires: expiresAt });
  });
});

describe('a page for signed-in users', () => {
  it('sends anyone else to sign in', async () => {
    expect(await outcomeOf(() => requireUser(localsFor(logs.logger)))).toEqual({ status: 303, location: '/sign-in' });
    const user = { id: randomUUID(), email: 'someone@example.com' };
    expect(await outcomeOf(() => requireUser(localsFor(logs.logger, 'request', user)))).toEqual({ data: user });
  });
});
