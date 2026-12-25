import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { invite } from '#lib/server/accounts/invites.js';
import { SESSION_COOKIE } from '#lib/server/accounts/request.js';
import { sessionUser, signIn } from '#lib/server/accounts/sessions.js';
import type { Connection } from '#lib/server/db/client.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions, load } from './+page.server.js';

const logs = captureLogs();
const PASSWORD = 'a long enough password';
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

describe('the page for choosing a password', () => {
  it('says whose password it is, and keeps the link from other sites', async () => {
    const { email, link } = await invited();
    expect(await open(link)).toEqual({ data: { email }, headers: { 'referrer-policy': 'same-origin', 'cache-control': 'private, no-store' } });
  });

  it('can be opened again until the password is chosen, and is gone after that', async () => {
    const { email, link } = await invited();
    for (let i = 0; i < 2; i++) expect(await open(link)).toMatchObject({ data: { email } });
    const { status, location, cookie } = await submit(link, PASSWORD);
    expect({ status, location }).toEqual({ status: 303, location: '/' });
    expect(await sessionUser(web.db, cookie!)).toMatchObject({ email });
    expect(await signIn(web.db, logs.logger, email, PASSWORD)).not.toBeNull();
    expect(await open(link)).toMatchObject(GONE);
    expect(await submit(link, 'another long password')).toMatchObject(GONE);
  });

  it.each(['https://a.example/set-password', 'https://a.example/set-password?token=', 'https://a.example/set-password?token=made-up'])('is gone for %s', async link => {
    expect(await open(link)).toMatchObject(GONE);
    expect(await submit(link, PASSWORD)).toMatchObject(GONE);
  });

  it('refuses a weak password or two that differ, and leaves the link working', async () => {
    const { email, link } = await invited();
    expect(await submit(link, 'too short')).toEqual({ status: 400, data: { message: 'Use at least 15 characters' }, cookie: undefined });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, reason: 'Use at least 15 characters', msg: 'New password refused' });
    expect(await submit(link, email)).toMatchObject({ status: 400, data: { message: 'Use something other than your email address' } });
    expect(await submit(link, PASSWORD, `${PASSWORD}!`)).toEqual({ status: 400, data: { message: 'The two passwords are not the same' }, cookie: undefined });
    expect(await open(link)).toMatchObject({ data: { email } });
  });

  it('asks for a password when the form comes without one', async () => {
    const { link } = await invited();
    const event = requestEvent(formPost(link, {}), '/set-password', localsFor(logs.logger));
    expect(await outcomeOf(() => actions.default(event as Parameters<typeof actions.default>[0]))).toEqual({ status: 400, data: { message: 'Enter your new password twice' } });
  });
});
