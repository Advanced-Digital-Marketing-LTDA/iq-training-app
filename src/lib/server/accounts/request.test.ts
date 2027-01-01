import { randomUUID } from 'node:crypto';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { forSome } from '../testing/arbitraries.js';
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

const anyName = fc.stringMatching(/^[a-z]{1,10}$/);

describe('the session hook', () => {
  it('names the signed-in user on the request and in its log lines, and keeps the page out of caches', async () => {
    await forSome(fc.constantFrom('public', 'max-age=60', 'no-cache'), async caching => {
      const { email, session } = await newSession();
      const { event, response, lines } = await visit(session.token, new Response('page', { headers: { 'cache-control': caching } }));
      expect(event.locals.user).toMatchObject({ email });
      event.locals.log.debug('Something happened');
      expect(lines().at(-1)).toMatchObject({ userId: event.locals.user!.id, requestId: event.locals.requestId });
      expect(response.headers.get('cache-control')).toBe('private, no-store');
    });
  });

  it('keeps a passed-through response, whose headers can’t be changed, out of caches', async () => {
    await forSome(fc.tuple(fc.constantFrom(301, 302, 303, 307, 308), anyName), async ([status, page]) => {
      const { session } = await newSession();
      const { response } = await visit(session.token, Response.redirect(`https://a.example/${page}`, status));
      expect([response.status, response.headers.get('location'), response.headers.get('cache-control')]).toEqual([status, `https://a.example/${page}`, 'private, no-store']);
    });
  });

  it('lets a visitor without a session through as nobody, and removes the cookie of one that is over', async () => {
    const { session } = await newSession();
    await endSession(db, logs.logger, session.token);
    const cookie = fc.option(fc.oneof(fc.constant(session.token), fc.string({ maxLength: 60 })), { nil: undefined });
    await forSome(
      fc.tuple(cookie, anyName),
      async ([token, caching]) => {
        const { event, response, lines } = await visit(token, new Response('page', { headers: { 'cache-control': caching } }));
        expect(event.locals.user).toBeNull();
        expect(event.cookies.get(SESSION_COOKIE)).toBeUndefined();
        expect(response.headers.get('cache-control')).toBe(caching);
        if (token !== undefined) expect(lines().at(-1)).toMatchObject({ level: 20, msg: 'Session has ended' });
      },
      20
    );
  });

  it('does not open the database for a visitor without a cookie', async () => {
    const handle = createSessionHandle(() => {
      throw new Error('opened the database');
    });
    await forSome(fc.tuple(anyName, anyName), async ([page, body]) => {
      const event = requestEvent(new Request(`https://a.example/${page}`), `/${page}`, localsFor(logs.logger));
      expect(await (await handle({ event, resolve: async () => new Response(body) })).text()).toBe(body);
    });
  });
});

describe('the session cookie', () => {
  it('is out of reach of scripts and other sites, and only sent encrypted when the page is', async () => {
    const expiry = fc.date({ min: new Date('2000-01-01T00:00:00Z'), max: new Date('2100-01-01T00:00:00Z'), noInvalidDate: true });
    await forSome(
      fc.tuple(fc.webUrl(), fc.string({ minLength: 1 }), expiry),
      async ([url, token, expiresAt]) => {
        const event = requestEvent(new Request(url), '/', localsFor(logs.logger));
        keepSignedIn(event, { token, expiresAt });
        expect(event.cookies.get(SESSION_COOKIE)).toBe(token);
        expect(event.cookies.options.get(SESSION_COOKIE)).toEqual({ path: '/', httpOnly: true, sameSite: 'lax', secure: url.startsWith('https:'), expires: expiresAt });
      },
      50
    );
  });
});

describe('a page for signed-in users', () => {
  it('gives the user, and sends anyone else to sign in', async () => {
    await forSome(fc.record({ id: fc.uuid(), email: fc.emailAddress() }), async user => {
      expect(await outcomeOf(() => requireUser(localsFor(logs.logger)))).toEqual({ status: 303, location: '/sign-in' });
      expect(await outcomeOf(() => requireUser(localsFor(logs.logger, 'request', user)))).toEqual({ data: user });
    });
  });
});
