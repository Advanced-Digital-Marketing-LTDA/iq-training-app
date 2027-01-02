import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { clientErrorReport, limitReports } from './client-error-report.js';
import { CLIENT_ERROR_MAX_BYTES } from './client-error-limits.js';
import { clientErrorSchema, type ClientErrorReport } from './client-error.js';

const requestId = '3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b';
const base = { requestId, kind: 'unknown' as const, status: undefined, url: 'https://a.example/x', routeId: '/x' };
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function errorWith(message: string, stack: string): Error {
  const error = new Error(message);
  error.stack = stack;
  return error;
}

describe('clientErrorReport', () => {
  it('keeps an error within the limits whole, whatever it says', async () => {
    const words = (maxLength: number) => fc.string({ unit: 'grapheme', maxLength });
    await fc.assert(
      fc.property(words(60), words(60), words(60), fc.option(words(20)), fc.option(fc.integer({ min: 100, max: 599 }), { nil: undefined }), (message, stack, url, routeId, status) => {
        expect(clientErrorReport({ ...base, url, routeId, status, error: errorWith(message, stack) })).toEqual({ requestId, kind: 'unknown', status, url, routeId, message, stack });
      })
    );
  });

  it('describes thrown values that are not errors, without a stack', async () => {
    const plain = fc.oneof(fc.string({ maxLength: 100 }), fc.integer(), fc.double(), fc.boolean(), fc.constant(null), fc.constant(undefined));
    await fc.assert(
      fc.property(plain, fc.string({ maxLength: 100 }), fc.string(), (thrown, message, key) => {
        expect(clientErrorReport({ ...base, error: thrown })).toMatchObject({ message: String(thrown), stack: undefined });
        expect(clientErrorReport({ ...base, error: { message } })).toMatchObject({ message, stack: undefined });
        const unreadable = Object.assign(Object.create(null) as object, key === 'message' ? {} : { [key]: message });
        expect(clientErrorReport({ ...base, error: unreadable }).message).toBe('A thrown object that cannot be read as text');
      })
    );
  });

  it('cuts long text at its limit, and never through a character', async () => {
    const past = (limit: number) => fc.integer({ min: limit + 1, max: limit * 2 });
    await fc.assert(
      fc.property(past(200), past(2000), past(8000), (routeId, message, stack) => {
        const report = clientErrorReport({ ...base, routeId: 'r'.repeat(routeId), url: 'u'.repeat(message), error: errorWith('m'.repeat(message), 's'.repeat(stack)) });
        expect([report.routeId?.length, report.url.length, report.message.length, report.stack?.length]).toEqual([200, 2000, 2000, 8000]);
      })
    );
    // Wherever the limit falls, a character of two units is whole or left out.
    await fc.assert(
      fc.property(fc.integer({ min: 1990, max: 2000 }), fc.integer({ min: 1, max: 20 }), (plain, pairs) => {
        const { message } = clientErrorReport({ ...base, error: `${'m'.repeat(plain)}${'😀'.repeat(pairs)}` });
        expect(message.isWellFormed()).toBe(true);
        expect(message.length).toBeGreaterThanOrEqual(Math.min(plain + pairs * 2, 1999));
      })
    );
  });

  it('builds a report the server accepts for any text in any language', async () => {
    const text = (maxLength: number) => fc.oneof(fc.string({ unit: 'binary', maxLength }), fc.tuple(fc.constantFrom('日', '😀', '\u0001', '"', '\ud800', 'é'), fc.nat(maxLength)).map(([unit, count]) => unit.repeat(count)));
    await fc.assert(
      fc.property(text(3000), text(9000), text(3000), fc.option(text(400)), (message, stack, url, routeId) => {
        const report = clientErrorReport({ ...base, url, routeId, error: errorWith(message, stack) });
        expect(clientErrorSchema.safeParse(report).success).toBe(true);
        expect(bytes(report)).toBeLessThanOrEqual(CLIENT_ERROR_MAX_BYTES);
        expect(message.startsWith(report.message)).toBe(true);
        expect(stack.startsWith(report.stack ?? 'missing')).toBe(true);
      })
    );
  });
});

describe('limitReports', () => {
  const reportOf = (message: string, stack = 'at a.js:1') => clientErrorReport({ ...base, error: errorWith(message, stack) });

  it('sends each different error once, up to the limit, then says once that the rest are left out', async () => {
    const thrown = fc.array(fc.record({ message: fc.nat(20), line: fc.nat(2) }), { maxLength: 80 });
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), thrown, (limit, errors) => {
        const sent: ClientErrorReport[] = [];
        const report = limitReports(each => sent.push(each), limit);
        const all = errors.map(({ message, line }) => reportOf(`error ${message}`, `at a.js:${line}`));
        for (const each of all) report(each);
        const different = [...new Map(all.map(each => [JSON.stringify([each.message, each.stack]), each])).values()];
        expect(sent.slice(0, limit)).toEqual(different.slice(0, limit));
        expect(sent.slice(limit).map(each => each.message)).toEqual(different.length > limit ? [`More than ${limit} different uncaught errors on this page; the rest are only in the browser console`] : []);
        for (const each of sent) expect(clientErrorSchema.safeParse(each).success).toBe(true);
      })
    );
  });
});
