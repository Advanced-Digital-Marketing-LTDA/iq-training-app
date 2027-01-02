import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { localsFor, requestEvent } from '#lib/server/testing/request-event.js';
import { load } from './+layout.server.js';

const visit = (user: App.Locals['user']) => load(requestEvent(new Request('https://a.example/'), '/', localsFor(captureLogs().logger, 'request', user)) as unknown as Parameters<typeof load>[0]);

it('gives every page the address of the signed-in user and nothing else about them', async () => {
  await fc.assert(
    fc.property(fc.record({ id: fc.uuid(), email: fc.emailAddress() }), fc.dictionary(fc.string().filter(name => name !== 'email' && name !== 'id'), fc.anything()), (user, more) => {
      expect(visit({ ...more, ...user })).toEqual({ email: user.email });
    })
  );
  expect(visit(null)).toEqual({ email: null });
});
