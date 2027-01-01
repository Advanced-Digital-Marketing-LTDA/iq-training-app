import { randomUUID } from 'node:crypto';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { invite } from '#lib/server/accounts/invites.js';
import { SESSION_COOKIE } from '#lib/server/accounts/request.js';
import { sessionUser, signIn } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { anyPassword, forSome } from '#lib/server/testing/arbitraries.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions, load } from './+page.server.js';

const logs = captureLogs();
const GONE = { status: 410, message: 'This link has expired or was already used. Ask for a new one.' };
let web: Connection;

beforeAll(async () => {
  web = await connectWebDatabase(inject('databaseUrl'), logs.logger);
});
afterAll(() => web.pool.end());

async function invited() {
  const email = `${randomUUID()}@example.com`;
  return { email, link: await invite(web.db, logs.logger, 'https://a.example', email) };
}

const open = (link: string) => {
  const headers: Record<string, string> = {};
  const event = { ...requestEvent(new Request(link), '/set-password', localsFor(logs.logger)), setHeaders: (set: Record<string, string>) => Object.assign(headers, set) };
  return outcomeOf(() => load(event as unknown as Parameters<typeof load>[0])).then(outcome => ({ ...outcome, headers }));
};

async function submit(link: string, password: string, repeated = password) {
  const event = requestEvent(formPost(link, { password, repeated }), '/set-password', localsFor(logs.logger));
  const outcome = await outcomeOf(() => actions.default(event as Parameters<typeof actions.default>[0]));
  return { ...outcome, cookie: event.cookies.get(SESSION_COOKIE) };
}

/** A link of the page with a token that the app never made, or with none. */
const madeUpLink = fc.option(fc.string(), { nil: undefined }).map(token => {
  const link = new URL('https://a.example/set-password');
  if (token !== undefined) link.searchParams.set('token', token);
  return link.href;
});

describe('the page for choosing a password', () => {
  it('says whose password it is until it is chosen, keeps the link from other sites, and is gone after that', async () => {
    await forSome(fc.record({ password: anyPassword, later: anyPassword, opens: fc.integer({ min: 1, max: 3 }) }), async ({ password, later, opens }) => {
      const { email, link } = await invited();
      for (let i = 0; i < opens; i++) expect(await open(link)).toEqual({ data: { email }, headers: { 'referrer-policy': 'same-origin', 'cache-control': 'private, no-store' } });
      const { status, location, cookie } = await submit(link, password);
      expect({ status, location }).toEqual({ status: 303, location: '/' });
      expect(await sessionUser(web.db, cookie!)).toMatchObject({ email });
      expect(await signIn(web.db, logs.logger, email, password)).not.toBeNull();
      expect(await open(link)).toMatchObject(GONE);
      expect(await submit(link, later)).toMatchObject(GONE);
    }, 3);
  });

  it('is gone for a link that the app did not make', async () => {
    await forSome(fc.tuple(madeUpLink, anyPassword), async ([link, password]) => {
      expect(await open(link)).toMatchObject(GONE);
      expect(await submit(link, password)).toMatchObject(GONE);
    }, 10);
  });

  it('refuses a weak password or two that differ, and leaves the link working', async () => {
    const { email, link } = await invited();
    const refused = (message: string) => ({ status: 400, data: { message }, cookie: undefined });
    await forSome(fc.record({ short: fc.string({ unit: 'grapheme-ascii', maxLength: 14 }), password: anyPassword, more: fc.string({ unit: 'grapheme-ascii', minLength: 1 }) }), async ({ short, password, more }) => {
      expect(await submit(link, short)).toEqual(refused('Use at least 15 characters'));
      expect(logs.lines().at(-1)).toMatchObject({ level: 40, reason: 'Use at least 15 characters', msg: 'New password refused' });
      expect(await submit(link, email.toUpperCase())).toEqual(refused('Use something other than your email address'));
      expect(await submit(link, password, password + more)).toEqual(refused('The two passwords are not the same'));
    }, 10);
    expect(await open(link)).toMatchObject({ data: { email } });
  });

  it('asks for a password when the form comes without one', async () => {
    const { link } = await invited();
    await forSome(fc.record({ field: fc.constantFrom('password', 'repeated'), value: anyPassword }), async ({ field, value }) => {
      for (const fields of [{}, { [field]: value }]) {
        const event = requestEvent(formPost(link, fields as Record<string, string>), '/set-password', localsFor(logs.logger));
        expect(await outcomeOf(() => actions.default(event as Parameters<typeof actions.default>[0]))).toEqual({ status: 400, data: { message: 'Enter your new password twice' } });
      }
    });
    expect(await open(link)).toMatchObject({ data: {} });
  });
});
