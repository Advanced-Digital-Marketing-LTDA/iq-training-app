import type { RequestEvent } from '@sveltejs/kit';
import { isHttpError } from '@sveltejs/kit';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { CLIENT_ERROR_MAX_BYTES, clientErrorRate } from '#lib/client-error-limits.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { localsFor, requestEvent } from '#lib/server/testing/request-event.js';
import { POST } from './+server.js';

const report = {
  requestId: '3f1c2b9a-6d1e-4c3b-9a7f-2e8d4c6b1a90',
  kind: 'unknown',
  url: 'https://a.example/inbox',
  routeId: '/inbox',
  message: 'Cannot read properties of undefined',
  stack: 'TypeError: Cannot read properties of undefined\n    at x'
};

let visitors = 0;
/** An address no other test has reported from, so that each test has its own rate limit. */
const newVisitor = () => `visitor-${(visitors += 1)}`;

async function post(body: string, contentType: string | null = 'application/json', address = newVisitor(), handler = POST) {
  const capture = captureLogs();
  const headers: Record<string, string> = contentType === null ? {} : { 'content-type': contentType };
  const request = new Request('https://a.example/api/client-errors', { method: 'POST', headers, body: new TextEncoder().encode(body) });
  const event = requestEvent(request, '/api/client-errors', localsFor(capture.logger), address);
  try {
    const response = await handler(event as unknown as RequestEvent<Record<string, never>, '/api/client-errors'>);
    return { status: response.status, lines: capture.lines() };
  } catch (thrown) {
    if (isHttpError(thrown)) return { status: thrown.status, message: thrown.body.message, lines: capture.lines() };
    throw thrown;
  }
}

describe('POST /api/client-errors', () => {
  it('logs a valid report at error level and answers 204', async () => {
    const { status, lines } = await post(JSON.stringify(report));
    expect(status).toBe(204);
    expect(lines[0]).toMatchObject({ level: 50, msg: 'Browser error', client: { requestId: report.requestId, kind: 'unknown', routeId: '/inbox' } });
  });

  it('logs a report at the level the server uses for the same error', async () => {
    const levels = [];
    for (const extra of [{ kind: 'framework', status: 404 }, { kind: 'framework', status: 500 }, { kind: 'app' }, { kind: 'unknown', status: 404 }]) {
      const { status, lines } = await post(JSON.stringify({ ...report, ...extra }));
      expect(status).toBe(204);
      levels.push(lines[0]?.level);
    }
    expect(levels).toEqual([20, 50, 40, 50]);
  });

  it('accepts JSON with a charset', async () => {
    expect((await post(JSON.stringify(report), 'application/json; charset=utf-8')).status).toBe(204);
  });

  it('accepts JSON whatever the case of its type and the space around it', async () => {
    for (const contentType of ['Application/JSON', 'application/json ; charset=utf-8']) expect((await post(JSON.stringify(report), contentType)).status).toBe(204);
  });

  it('refuses reports from an address over its limit with 429 without logging them, and still takes them from another', async () => {
    const address = newVisitor();
    for (let sent = 0; sent < clientErrorRate.perClient; sent += 1) expect((await post(JSON.stringify(report), undefined, address)).status).toBe(204);
    expect(await post(JSON.stringify(report), undefined, address)).toEqual({ status: 429, message: 'Too many reports; try again in a minute', lines: [] });
    expect((await post(JSON.stringify(report))).status).toBe(204);
  });

  it('refuses every address with 429 once all of them together reach the limit', async () => {
    // A fresh copy of the route, so its count starts at zero and does not use up the other tests' limit.
    vi.resetModules();
    const fresh = (await import('./+server.js')).POST;
    for (let sent = 0; sent < clientErrorRate.total; sent += 1) expect((await post(JSON.stringify(report), undefined, newVisitor(), fresh)).status).toBe(204);
    expect((await post(JSON.stringify(report), undefined, newVisitor(), fresh)).status).toBe(429);
  });

  it('counts refused reports towards the limit too', async () => {
    const address = newVisitor();
    for (let sent = 0; sent < clientErrorRate.perClient; sent += 1) expect((await post('{not json', undefined, address)).status).toBe(400);
    expect((await post(JSON.stringify(report), undefined, address)).status).toBe(429);
  });

  it('refuses other or missing content types with 415', async () => {
    for (const contentType of ['application/jsonx', 'application/json-seq', 'text/plain', 'text/plain; application/json', null]) {
      expect(await post(JSON.stringify(report), contentType)).toMatchObject({ status: 415, message: 'Send the report as application/json' });
    }
  });

  it('accepts a report of exactly the size limit and refuses one byte more with 413', async () => {
    const atLimit = JSON.stringify(report).padEnd(CLIENT_ERROR_MAX_BYTES, ' ');
    expect((await post(atLimit)).status).toBe(204);
    expect(await post(`${atLimit} `)).toMatchObject({ status: 413, message: 'Report too large' });
  });

  it('refuses a body that is not JSON with 400 and logs the parse failure', async () => {
    const { status, message, lines } = await post('{not json');
    expect(status).toBe(400);
    expect(message).toBe('Report is not valid JSON');
    expect(lines[0]).toMatchObject({ level: 40, msg: 'Client error report is not JSON', err: { type: 'SyntaxError' } });
  });

  it('refuses any report with a wrong or extra field with 400 and logs which field', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constant({ ...report, requestId: 'nope' }),
          fc.constant({ ...report, kind: 'validation' }),
          fc.constant({ ...report, status: 99 }),
          fc.constant({ ...report, extra: true }),
          fc.constant({ ...report, url: 'x'.repeat(2001) }),
          fc.constant({ ...report, routeId: undefined })
        ),
        async bad => {
          const { status, message, lines } = await post(JSON.stringify(bad));
          expect(status).toBe(400);
          expect(message).toBe('Report does not match the expected shape');
          expect(lines[0]).toMatchObject({ level: 40, msg: 'Client error report rejected' });
          expect((lines[0]?.issues as unknown[]).length).toBeGreaterThan(0);
        }
      )
    );
  });

  it('logs the path and message of each rejected field', async () => {
    const { lines } = await post(JSON.stringify({ ...report, requestId: 'nope' }));
    expect(lines[0]?.issues).toStrictEqual([{ path: ['requestId'], message: expect.any(String) }]);
  });
});
