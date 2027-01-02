import type { RequestEvent } from '@sveltejs/kit';
import { isHttpError } from '@sveltejs/kit';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIENT_ERROR_MAX_BYTES, clientErrorRate } from '#lib/client-error-limits.js';
import { reportFor } from '#lib/errors.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { localsFor, requestEvent } from '#lib/server/testing/request-event.js';

let visitors = 0;
/** An address no other test has reported from, so that each test has its own rate limit. */
const newVisitor = () => `visitor-${(visitors += 1)}`;

let handler: typeof import('./+server.js').POST;
// A fresh copy of the route for each test, so that the count of all reports together starts at zero.
beforeEach(async () => {
  vi.resetModules();
  handler = (await import('./+server.js')).POST;
});

async function post(body: string, contentType: string | null = 'application/json', address = newVisitor()) {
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

const text = fc.string({ maxLength: 100 });
const anyReport = fc.record(
  { requestId: fc.uuid(), kind: fc.constantFrom('app' as const, 'framework' as const, 'unknown' as const), status: fc.integer({ min: 100, max: 599 }), url: text, routeId: fc.option(text), message: text, stack: text },
  { requiredKeys: ['requestId', 'kind', 'url', 'routeId', 'message'] }
);
/** The content type of JSON, as some browser or library writes it. */
const jsonType = fc.constantFrom('application/json', 'application/json; charset=utf-8', 'Application/JSON', 'application/json ; charset=utf-8', 'APPLICATION/JSON;charset=UTF-8');
const notJson = fc.string().filter(body => {
  try {
    JSON.parse(body);
    return false;
  } catch {
    return true;
  }
});
/** One field of a report with a value that it can't have. */
const wrongField = fc.oneof(
  fc.record({ requestId: text.filter(id => id.length !== 36) }),
  fc.record({ kind: text.filter(kind => !['app', 'framework', 'unknown'].includes(kind)) }),
  fc.record({ status: fc.oneof(fc.integer({ max: 99 }), fc.integer({ min: 600 }), text) }),
  fc.record({ url: fc.oneof(fc.integer({ min: 2001, max: 4000 }).map(length => 'x'.repeat(length)), fc.integer()) }),
  fc.record({ routeId: fc.oneof(fc.integer({ min: 201, max: 400 }).map(length => 'x'.repeat(length)), fc.boolean()) }),
  fc.record({ message: fc.oneof(fc.integer({ min: 2001, max: 4000 }).map(length => 'x'.repeat(length)), fc.constant(null)) }),
  fc.record({ stack: fc.oneof(fc.integer({ min: 8001, max: 9000 }).map(length => 'x'.repeat(length)), fc.integer()) })
);
const anyBody = anyReport.map(report => JSON.stringify(report));
const anyAddress = fc.string({ minLength: 1 }).map(name => `${newVisitor()} ${name}`);

describe('POST /api/client-errors', () => {
  it('logs every valid report at the level the server uses for the same error, and answers 204', async () => {
    await fc.assert(
      fc.asyncProperty(anyReport, jsonType, async (report, contentType) => {
        const { status, lines } = await post(JSON.stringify(report), contentType);
        expect(status).toBe(204);
        const level = { debug: 20, warn: 40, error: 50 }[reportFor(report.kind, report.status).level];
        // The logger leaves debug lines out unless it is asked for them.
        expect(lines[0]).toMatchObject({ level, msg: 'Browser error', client: { requestId: report.requestId, kind: report.kind } });
      })
    );
  });

  it('refuses reports from an address over its limit with 429 without logging them, whether they were taken or not, and still takes them from another', async () => {
    await fc.assert(
      fc.asyncProperty(anyAddress, anyBody, fc.boolean(), async (address, body, isGood) => {
        for (let sent = 0; sent < clientErrorRate.perClient; sent += 1) expect((await post(isGood ? body : '{not json', undefined, address)).status).toBe(isGood ? 204 : 400);
        expect(await post(body, undefined, address)).toEqual({ status: 429, message: 'Too many reports; try again in a minute', lines: [] });
        expect((await post(body)).status).toBe(204);
      }),
      { numRuns: 4 }
    );
  });

  it('refuses every address with 429 once all of them together reach the limit', async () => {
    const [body] = await fc.sample(anyBody, { numRuns: 1 });
    for (let sent = 0; sent < clientErrorRate.total; sent += 1) expect((await post(body!)).status).toBe(204);
    expect((await post(body!)).status).toBe(429);
  });

  it('refuses other or missing content types with 415', async () => {
    const other = fc.option(fc.oneof(fc.constantFrom('application/jsonx', 'application/json-seq', 'text/plain', 'text/plain; application/json'), fc.stringMatching(/^[a-z]{1,12}\/[a-z]{1,12}$/)).filter(type => type !== 'application/json'));
    await fc.assert(
      fc.asyncProperty(anyBody, other, async (body, contentType) => {
        expect(await post(body, contentType)).toMatchObject({ status: 415, message: 'Send the report as application/json' });
      })
    );
  });

  it('accepts a report up to the size limit and refuses a larger one with 413', async () => {
    await fc.assert(
      fc.asyncProperty(anyBody, fc.nat(1000), fc.integer({ min: 1, max: 1000 }), async (body, under, over) => {
        const ofSize = (bytes: number) => body + ' '.repeat(bytes - Buffer.byteLength(body));
        expect((await post(ofSize(CLIENT_ERROR_MAX_BYTES - under))).status).toBe(204);
        expect((await post(ofSize(CLIENT_ERROR_MAX_BYTES))).status).toBe(204);
        expect(await post(ofSize(CLIENT_ERROR_MAX_BYTES + over))).toMatchObject({ status: 413, message: 'Report too large' });
      })
    );
  });

  it('refuses a body that is not JSON with 400 and logs the parse failure', async () => {
    await fc.assert(
      fc.asyncProperty(notJson, async body => {
        const { status, message, lines } = await post(body);
        expect(status).toBe(400);
        expect(message).toBe('Report is not valid JSON');
        expect(lines[0]).toMatchObject({ level: 40, msg: 'Client error report is not JSON', err: { type: 'SyntaxError' } });
      })
    );
  });

  it('refuses any report with a wrong or extra field with 400 and logs which field', async () => {
    const extra = fc.string({ minLength: 1 }).filter(name => !['requestId', 'kind', 'status', 'url', 'routeId', 'message', 'stack', '__proto__'].includes(name));
    const broken = fc.oneof(
      wrongField.map(change => ({ change, path: Object.keys(change) })),
      extra.map(name => ({ change: { [name]: true }, path: [] as string[] }))
    );
    await fc.assert(
      fc.asyncProperty(anyReport, broken, async (report, { change, path }) => {
        const { status, message, lines } = await post(JSON.stringify({ ...report, ...change }));
        expect(status).toBe(400);
        expect(message).toBe('Report does not match the expected shape');
        expect(lines[0]).toMatchObject({ level: 40, msg: 'Client error report rejected' });
        expect(lines[0]?.issues).toStrictEqual([{ path, message: expect.any(String) }]);
      })
    );
  });
});
