import { randomUUID } from 'node:crypto';
import * as fc from 'fast-check';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { choosePassword, invite } from '#lib/server/accounts/invites.js';
import { SESSION_COOKIE } from '#lib/server/accounts/request.js';
import { sessionUser } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { anyPassword, forSome } from '#lib/server/testing/arbitraries.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { POST } from './+server.js';

const logs = captureLogs();
let web: Connection;
beforeAll(async () => {
  web = await connectWebDatabase(inject('databaseUrl'), logs.logger);
});
afterAll(() => web.pool.end());

async function signOut(token?: string) {
  const event = requestEvent(formPost('https://a.example/sign-out', {}), '/sign-out', localsFor(logs.logger));
  if (token !== undefined) event.cookies.set(SESSION_COOKIE, token, {});
  return { ...(await outcomeOf(() => POST(event as Parameters<typeof POST>[0]))), cookie: event.cookies.get(SESSION_COOKIE) };
}

it('signing out ends the session, removes the cookie and goes to the sign-in page', async () => {
  await forSome(anyPassword, async password => {
    const signedIn = async () => {
      const link = new URL(await invite(web.db, logs.logger, 'https://a.example', `${randomUUID()}@example.com`));
      return (await choosePassword(web.db, logs.logger, link.searchParams.get('token')!, password))!.token;
    };
    const [token, other] = [await signedIn(), await signedIn()];
    expect(await signOut(token)).toEqual({ status: 303, location: '/sign-in', cookie: undefined });
    expect(await sessionUser(web.db, token)).toBeNull();
    expect(await sessionUser(web.db, other)).not.toBeNull();
  }, 3);
});

it('signing out without a session of the app goes to the sign-in page too', async () => {
  await forSome(fc.option(fc.string(), { nil: undefined }), async cookie => {
    expect(await signOut(cookie)).toEqual({ status: 303, location: '/sign-in', cookie: undefined });
  }, 10);
});
