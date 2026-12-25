import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { localsFor, requestEvent } from '#lib/server/testing/request-event.js';
import { load } from './+layout.server.js';

it('gives every page the address of the signed-in user and nothing else about them', () => {
  const visit = (user: App.Locals['user']) => load(requestEvent(new Request('https://a.example/'), '/', localsFor(captureLogs().logger, 'request', user)) as unknown as Parameters<typeof load>[0]);
  expect(visit({ id: randomUUID(), email: 'someone@example.com' })).toEqual({ email: 'someone@example.com' });
  expect(visit(null)).toEqual({ email: null });
});
