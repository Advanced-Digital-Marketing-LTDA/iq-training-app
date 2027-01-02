import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { connectionConfig, describeTarget } from './config.js';

const caFile = join(mkdtempSync(join(tmpdir(), 'iq-ca-')), 'ca.crt');
writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');

const anyWord = fc.stringMatching(/^[a-z][a-z0-9]{0,15}$/);
const anyTarget = fc.record({ host: fc.oneof(fc.domain(), fc.ipV4(), fc.ipV6()), port: fc.option(fc.integer({ min: 1, max: 65_535 }), { nil: undefined }), user: anyWord, password: anyWord, database: anyWord });
type Target = typeof anyTarget extends fc.Arbitrary<infer T> ? T : never;

/** The URL that says this, and the host as the connection takes it. */
function urlOf({ host, port, user, password, database }: Target, query: string): { url: string; host: string } {
  const written = host.includes(':') ? `[${host}]` : host;
  const url = `postgres://${user}:${password}@${written}${port === undefined ? '' : `:${port}`}/${database}?${query}`;
  // The parser writes an address in its shortest form.
  return { url, host: new URL(url).hostname.replace(/^\[|\]$/g, '') };
}

const plain = ({ port, user, password, database }: Target, host: string) => ({ host, port: port ?? 5432, user, password, database });

describe('connectionConfig', () => {
  it('turns verify-full into a TLS connection that checks the server against the CA file', async () => {
    await fc.assert(
      fc.property(anyTarget, fc.string({ unit: 'grapheme', maxLength: 200 }), (target, certificate) => {
        writeFileSync(caFile, certificate);
        const { url, host } = urlOf(target, `sslmode=verify-full&sslrootcert=${caFile}`);
        expect(connectionConfig(url)).toEqual({ ...plain(target, host), ssl: { ca: certificate, rejectUnauthorized: true } });
      })
    );
  });

  it('turns sslmode=disable into a plain connection, on the default port when none is given, and unwraps an IPv6 host', async () => {
    await fc.assert(
      fc.property(anyTarget, target => {
        const { url, host } = urlOf(target, 'sslmode=disable');
        expect(connectionConfig(url)).toEqual({ ...plain(target, host), ssl: false });
      })
    );
  });

  it('fails loudly when the CA file is missing', async () => {
    await fc.assert(
      fc.property(anyTarget, anyWord, (target, missing) => {
        expect(() => connectionConfig(urlOf(target, `sslmode=verify-full&sslrootcert=/no/such/${missing}`).url)).toThrow(/ENOENT/);
      })
    );
  });

  it('refuses a URL that did not pass validation instead of guessing a TLS mode', async () => {
    const mode = fc.option(fc.oneof(anyWord.filter(word => word !== 'disable'), fc.constantFrom('require', 'prefer', 'verify-ca', 'verify-full')), { nil: undefined });
    await fc.assert(
      fc.property(anyTarget, mode, (target, sslmode) => {
        // With verify-full, the CA file is what is missing.
        const ca = sslmode === undefined || sslmode === 'verify-full' ? '' : `&sslrootcert=${caFile}`;
        const { url } = urlOf(target, `${sslmode === undefined ? '' : `sslmode=${sslmode}`}${ca}`);
        expect(() => connectionConfig(url)).toThrow(`Database URL for ${new URL(url).hostname} has sslmode=${sslmode ?? '(none)'}; only a validated URL may be used`);
      })
    );
  });

  it('decodes any role, password and database the URL encodes', async () => {
    // A URL path cannot hold a database named . or .., even escaped: the parser drops dot segments.
    const database = fc.string({ minLength: 1, unit: 'grapheme' }).filter(name => name !== '.' && name !== '..');
    await fc.assert(
      fc.property(fc.string({ minLength: 1, unit: 'grapheme' }), fc.string({ minLength: 1, unit: 'grapheme' }), database, (user, password, database) => {
        const url = new URL('postgres://placeholder@127.0.0.1/x?sslmode=disable');
        url.username = encodeURIComponent(user);
        url.password = encodeURIComponent(password);
        url.pathname = `/${encodeURIComponent(database)}`;
        expect(connectionConfig(url.href)).toMatchObject({ user, password, database });
      })
    );
  });
});

describe('describeTarget', () => {
  it('names the host, database and role, and never the password', async () => {
    await fc.assert(
      fc.property(anyTarget, fc.uuid(), (target, password) => {
        const { url } = urlOf({ ...target, password }, 'sslmode=disable');
        const told = describeTarget(url);
        expect(told).toEqual({ host: new URL(url).host, database: target.database, role: target.user });
        expect(JSON.stringify(told)).not.toContain(password);
      })
    );
  });
});
