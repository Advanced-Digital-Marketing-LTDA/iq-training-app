import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './+server.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('GET /build.json', () => {
  it('reports the commit of the build, or local on a developer build', async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(fc.constant('local'), fc.stringMatching(/^[a-fA-F0-9]{40}$/)), async commit => {
        vi.stubEnv('SOURCE_COMMIT', commit);
        const response = GET();
        expect(response.headers.get('content-type')).toBe('application/json');
        expect(await response.json()).toEqual({ commit });
      })
    );
  });

  it('fails the prerender without a commit that is a full SHA', async () => {
    await fc.assert(
      fc.property(fc.option(fc.oneof(fc.string(), fc.stringMatching(/^[a-f0-9]{39}[g-z]$/)).filter(value => value !== 'local' && !/^[a-fA-F0-9]{40}$/.test(value)), { nil: undefined }), value => {
        vi.stubEnv('SOURCE_COMMIT', value);
        expect(() => GET()).toThrow(/SOURCE_COMMIT: /);
      })
    );
  });
});
