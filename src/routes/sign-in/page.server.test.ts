import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { SESSION_COOKIE } from '#lib/server/accounts/request.js';
import { choosePassword, invite } from '#lib/server/accounts/invites.js';
import { passwordProblem } from '#lib/server/accounts/password.js';
import { sessionUser } from '#lib/server/accounts/sessions.js';
import { signInRate } from '#lib/server/accounts/limits.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import type { Connection } from '#lib/server/db/client.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions, load } from './+page.server.js';

const logs = captureLogs();
const PASSWORD = 'a long enough password';
/** Refused before it is hashed, so that many tries take little time. */
const TOO_LONG = 'x'.repeat(1001);
const EMAIL = `${randomUUID()}@example.com`;
let web: Connection;

beforeAll(async () => {
  web = await connectWebDatabase(inject('databaseUrl'), logs.logger);
  const link = new URL(await invite(web.db, logs.logger, 'https://a.example', EMAIL));
  await choosePassword(web.db, logs.logger, link.searchParams.get('token')!, PASSWORD);
});
afterAll(() => web.pool.end());

let visitors = 0;
/** An address no other test has signed in from, so that each test has its own rate limit. */
const newVisitor = () => `visitor-${(visitors += 1)}`;

async function submit(fields: Record<string, string>, address = newVisitor()) {
  const event = requestEvent(formPost('https://a.example/sign-in', fields), '/sign-in', localsFor(logs.logger), address);
  const outcome = await outcomeOf(() => actions.default(event as Parameters<typeof actions.default>[0]));
  return { ...outcome, cookie: event.cookies.get(SESSION_COOKIE) };
}

describe('the sign-in form', () => {
  it('signs in and goes home, however the address is written', async () => {
    const { status, location, cookie } = await submit({ email: ` ${EMAIL.toUpperCase()} `, password: PASSWORD });
    expect({ status, location }).toEqual({ status: 303, location: '/' });
    expect(await sessionUser(web.db, cookie!)).toMatchObject({ email: EMAIL });
  });

  it('gives the same answer for a wrong password and an unknown address', async () => {
    for (const email of [EMAIL, 'nobody@example.com']) {
      expect(await submit({ email, password: 'not the password' })).toEqual({ status: 400, data: { email, message: 'The email address or password is wrong' }, cookie: undefined });
    }
  });

  it.each([{}, { email: EMAIL }, { password: PASSWORD }, { email: 'not an address', password: PASSWORD }, { email: EMAIL, password: '' }])('asks for what is missing from %j', async fields => {
    expect(await submit(fields as Record<string, string>)).toEqual({ status: 400, data: { email: (fields as { email?: string }).email ?? '', message: 'Enter your email address and password' }, cookie: undefined });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, fields: expect.arrayContaining([expect.stringMatching(/^(email|password)$/)]), msg: 'Sign-in form is incomplete' });
  });

  it('takes a password of the greatest length whose accents are stored apart from the letters', async () => {
    const email = `${randomUUID()}@example.com`;
    const password = 'ếệễểề'.repeat(200).normalize('NFD');
    const link = new URL(await invite(web.db, logs.logger, 'https://a.example', email));
    expect(passwordProblem(password, email)).toBeNull();
    await choosePassword(web.db, logs.logger, link.searchParams.get('token')!, password);
    expect((await submit({ email, password })).status).toBe(303);
  });

  it('refuses an address that has tried too often, even with the right password, and still takes another', async () => {
    const address = newVisitor();
    for (let tried = 0; tried < signInRate.perClient; tried++) expect((await submit({ email: EMAIL, password: TOO_LONG }, address)).status).toBe(400);
    expect(await submit({ email: EMAIL, password: PASSWORD }, address)).toEqual({ status: 429, data: { email: EMAIL, message: 'Too many tries. Wait 15 minutes and try again' }, cookie: undefined });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, client: address, msg: 'Sign-in stopped by the rate limit' });
    expect((await submit({ email: EMAIL, password: PASSWORD })).status).toBe(303);
  });

  it('counts no try for a form that is incomplete', async () => {
    const address = newVisitor();
    for (let sent = 0; sent <= signInRate.perClient; sent++) await submit({ email: EMAIL }, address);
    expect((await submit({ email: EMAIL, password: PASSWORD }, address)).status).toBe(303);
  });

  it('logs the address a refused sign-in came from', async () => {
    const address = newVisitor();
    await submit({ email: EMAIL, password: 'not the password' }, address);
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, client: address, msg: 'Sign-in refused' });
  });
});

describe('the sign-in page', () => {
  it('sends a user who is signed in home, and lets anyone else stay', async () => {
    const visit = (user: App.Locals['user']) => outcomeOf(() => load(requestEvent(new Request('https://a.example/sign-in'), '/sign-in', localsFor(logs.logger, 'request', user)) as unknown as Parameters<typeof load>[0]));
    expect(await visit({ id: randomUUID(), email: EMAIL })).toEqual({ status: 303, location: '/' });
    expect(await visit(null)).toEqual({ data: undefined });
  });
});

// Last, since it uses up the tries of the whole file.
describe('all visitors together', () => {
  it('are stopped once they have tried too often, even one with the right password', async () => {
    let tried = 0;
    while ((await submit({ email: EMAIL, password: TOO_LONG })).status === 400) tried++;
    expect(tried).toBeLessThanOrEqual(signInRate.total);
    expect(tried).toBeGreaterThan(signInRate.perClient);
    expect((await submit({ email: EMAIL, password: PASSWORD })).status).toBe(429);
  }, 30_000);
});
