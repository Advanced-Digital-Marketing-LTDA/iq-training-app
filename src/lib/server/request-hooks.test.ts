import type { RequestEvent } from '@sveltejs/kit';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createHandle, createHandleError } from './request-hooks.js';
import { captureLogs } from './testing/log-capture.js';
import { localsFor, requestEvent } from './testing/request-event.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const anyName = fc.stringMatching(/^[a-z]{1,10}$/);
const anyMethod = fc.constantFrom('GET', 'POST', 'PUT', 'PATCH', 'DELETE');
/** A status that a response with a body can have. */
const anyStatus = fc.integer({ min: 200, max: 599 }).filter(status => ![204, 205, 304].includes(status));
const levelOf = (status: number) => (status >= 500 ? 50 : status >= 400 && status !== 404 ? 40 : 20);

async function run(response: Response, method = 'GET', path = '/') {
  const capture = captureLogs();
  const handle = createHandle(capture.logger);
  const event = requestEvent(new Request(`https://a.example${path}?x=1`, { method }), path);
  const out = await handle({ event, resolve: async () => response });
  return { out, event, lines: capture.lines() };
}

describe('createHandle', () => {
  it('gives each request its own UUID, returned as x-request-id and stamped on every log line', async () => {
    await fc.assert(
      fc.asyncProperty(anyMethod, anyName, async (method, page) => {
        const first = await run(new Response('body'), method, `/${page}`);
        const second = await run(new Response('body'), method, `/${page}`);
        const id = first.out.headers.get('x-request-id');
        expect(id).toMatch(UUID_V4);
        expect(second.out.headers.get('x-request-id')).not.toBe(id);
        expect(first.event.locals.requestId).toBe(id);
        expect(first.lines).toHaveLength(2);
        for (const line of first.lines) expect(line).toMatchObject({ requestId: id, method, path: `/${page}` });
      })
    );
  });

  it('logs arrival with the route, and completion with duration at the level that the status deserves', async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(anyStatus, fc.constantFrom(399, 400, 404, 499, 500)), anyName, async (status, page) => {
        const { lines } = await run(new Response('body', { status }), 'GET', `/${page}`);
        expect(lines[0]).toMatchObject({ level: 20, msg: 'Request received', route: `/${page}` });
        expect(lines[1]).toMatchObject({ level: levelOf(status), msg: 'Request completed', status });
        expect(lines[1]?.ms).toBeGreaterThanOrEqual(0);
        expect(lines[1]?.ms).toBeLessThan(5000);
      })
    );
  });

  it('keeps the status, body and headers of the resolved response, also of one whose headers can’t be changed', async () => {
    await fc.assert(
      fc.asyncProperty(anyStatus, fc.string(), anyName, anyName, fc.constantFrom(301, 302, 303, 307, 308), async (status, body, statusText, value, redirected) => {
        const { out } = await run(new Response(body, { status, statusText, headers: { 'x-a': value } }));
        expect([out.status, out.statusText, out.headers.get('x-a')]).toEqual([status, statusText, value]);
        expect(await out.text()).toBe(new TextDecoder().decode(new TextEncoder().encode(body)));
        const passed = await run(Response.redirect(`https://a.example/${value}`, redirected));
        expect([passed.out.status, passed.out.headers.get('location')]).toEqual([redirected, `https://a.example/${value}`]);
        expect(passed.out.headers.get('x-request-id')).toMatch(UUID_V4);
      })
    );
  });
});

describe('createHandleError', () => {
  function setup(requestId: string, fresh: string, path: string, withLocals = true) {
    const capture = captureLogs();
    const handleError = createHandleError(capture.logger, () => fresh);
    const locals = withLocals ? localsFor(capture.logger, requestId) : {};
    const event = requestEvent(new Request(`https://a.example${path}`), path, locals) as RequestEvent;
    return { capture, handleError, event };
  }
  const anyError = fc.record({ requestId: fc.uuid(), path: anyName.map(name => `/${name}`), status: fc.oneof(fc.integer({ min: 400, max: 599 }), fc.constant(404)), message: anyName });

  it('hides an unknown error message from the visitor and logs it at error with the stack', async () => {
    await fc.assert(
      fc.asyncProperty(anyError, async ({ requestId, path, message }) => {
        const { capture, handleError, event } = setup(requestId, 'fresh-id', path);
        const result = await handleError({ kind: 'unknown', error: new Error(`${message} password=SECRET-${message} failed`), event });
        expect(result).toStrictEqual({ message: 'Something went wrong', requestId });
        const line = capture.lines()[0];
        expect(line).toMatchObject({ level: 50, requestId, kind: 'unknown', route: path, msg: 'Request error' });
        expect(String((line?.err as Record<string, unknown>).stack)).toContain(`${message} password`);
        expect(capture.raw()).not.toContain(`SECRET-${message}`);
      })
    );
  });

  it('keeps the messages of the app and the framework for the visitor, and logs them at the level of their status', async () => {
    await fc.assert(
      fc.asyncProperty(anyError, fc.constantFrom('app' as const, 'framework' as const), async ({ requestId, path, status, message }, kind) => {
        const { capture, handleError, event } = setup(requestId, 'fresh-id', path);
        const result = await handleError({ kind, error: { status, message, requestId: 'r' }, event } as Parameters<typeof handleError>[0]);
        expect(result).toStrictEqual({ requestId });
        expect(capture.lines()).toMatchObject([{ level: levelOf(status), kind, status, requestId }]);
      })
    );
  });

  it('logs validation issues by path and message', async () => {
    const issue = fc.record({ path: fc.array(anyName, { maxLength: 3 }), message: anyName });
    await fc.assert(
      fc.asyncProperty(anyError, fc.array(issue, { minLength: 1, maxLength: 4 }), anyName, async ({ requestId, path, message }, issues, name) => {
        const { capture, handleError, event } = setup(requestId, 'fresh-id', path);
        await handleError({ kind: 'validation', error: { status: 400, message }, issues, remote: { name, file: `src/${name}.remote.ts` }, event });
        expect(capture.lines()[0]).toMatchObject({ level: 40, issues, remote: { name } });
      })
    );
  });

  it('logs loudly, with a fresh id, an error raised before handle set up the request', async () => {
    await fc.assert(
      fc.asyncProperty(anyError, fc.uuid(), async ({ requestId, path, status, message }, fresh) => {
        const { capture, handleError, event } = setup(requestId, fresh, path, false);
        const result = await handleError({ kind: 'framework', error: { status, message }, event });
        expect(result).toStrictEqual({ requestId: fresh });
        expect(capture.lines()).toMatchObject([
          { level: 50, requestId: fresh, method: 'GET', path, route: path, msg: 'Error raised before the request hook set a request id' },
          { level: levelOf(status), requestId: fresh, status, msg: 'Request error' }
        ]);
      })
    );
  });
});
