import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { levelForStatus, reportFor, statusOf, type CaughtKind } from './errors.js';

const anyStatus = fc.oneof(fc.integer({ min: 100, max: 599 }), fc.constantFrom(399, 400, 404, 499, 500));
const carrying = fc.constantFrom<CaughtKind>('app', 'framework', 'validation');

describe('levelForStatus', () => {
  it('logs server failures as errors, 404s and successes at debug, and other client errors as warnings', async () => {
    await fc.assert(
      fc.property(anyStatus, status => {
        const expected = status >= 500 ? 'error' : status >= 400 && status !== 404 ? 'warn' : 'debug';
        expect(levelForStatus(status)).toBe(expected);
      }),
      { numRuns: 500 }
    );
  });
});

describe('statusOf', () => {
  it('reads the number SvelteKit attaches to app, framework and validation errors, and has none without one', async () => {
    const without = fc.oneof(fc.anything().filter(value => typeof (value as { status?: unknown } | null | undefined)?.status !== 'number'), fc.record({ status: fc.string() }), fc.record({ message: fc.string() }));
    await fc.assert(
      fc.property(carrying, anyStatus, fc.string(), without, (kind, status, message, other) => {
        expect(statusOf(kind, { status, message })).toBe(status);
        expect(statusOf(kind, other)).toBeUndefined();
      })
    );
  });

  it('has no status for unknown errors, whatever they carry', async () => {
    await fc.assert(
      fc.property(anyStatus, status => {
        expect(statusOf('unknown', { status })).toBeUndefined();
      })
    );
  });
});

describe('reportFor', () => {
  it('always logs unknown errors as errors and hides their message', async () => {
    await fc.assert(
      fc.property(fc.option(anyStatus, { nil: undefined }), status => {
        expect(reportFor('unknown', status)).toEqual({ level: 'error', publicMessage: 'Something went wrong' });
      })
    );
  });

  it('passes the other messages through, at the level their status deserves, and warns without a status', async () => {
    await fc.assert(
      fc.property(carrying, fc.option(anyStatus, { nil: undefined }), (kind, status) => {
        expect(reportFor(kind, status)).toEqual({ level: status === undefined ? 'warn' : levelForStatus(status) });
      })
    );
  });
});
