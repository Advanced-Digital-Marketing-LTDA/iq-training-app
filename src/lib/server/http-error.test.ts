import { isHttpError } from '@sveltejs/kit';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { httpError } from './http-error.js';
import { captureLogs } from './testing/log-capture.js';
import { localsFor } from './testing/request-event.js';

describe('httpError', () => {
  it('throws a SvelteKit error with the status, the visitor message and the request id', async () => {
    const logger = captureLogs().logger;
    await fc.assert(
      fc.property(fc.uuid(), fc.integer({ min: 400, max: 599 }), fc.string(), (requestId, status, message) => {
        let thrown: unknown;
        try {
          httpError(localsFor(logger, requestId), status, message);
        } catch (error) {
          thrown = error;
        }
        if (!isHttpError(thrown)) throw new Error('expected httpError to throw a SvelteKit error');
        expect(thrown.status).toBe(status);
        expect(thrown.body).toStrictEqual({ status, message, requestId });
      })
    );
  });
});
