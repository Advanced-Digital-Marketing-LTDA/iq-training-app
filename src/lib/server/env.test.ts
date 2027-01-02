import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ConfigError, loadInviteEnv, loadMigrationEnv, loadReportEnv, loadSetupEnv, loadWebEnv, logLevelOf, parseEnv, sourceCommitOf } from './env.js';

const LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'];
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const TLS_RULE = 'must use sslmode=verify-full with sslrootcert=<CA file>; sslmode=disable is allowed only for a database on this machine';

const anyWord = fc.stringMatching(/^[a-z]{1,12}$/);
const anyLevel = fc.constantFrom(...LEVELS);
const hex = (minLength: number, maxLength: number) => fc.string({ unit: fc.constantFrom(...'0123456789abcdefABCDEF'), minLength, maxLength });
const anyCommit = fc.oneof(fc.constant('local'), hex(40, 40));
const anyOrigin = fc
  .tuple(fc.constantFrom('http', 'https'), fc.domain(), fc.option(fc.integer({ min: 1, max: 65_535 })))
  .map(([scheme, host, port]) => new URL(`${scheme}://${host}${port === null ? '' : `:${port}`}`).origin);
const anyRemoteHost = fc.oneof(
  fc.domain(),
  fc.ipV4().filter(address => address !== '127.0.0.1'),
  anyWord.filter(host => host !== 'localhost'),
  // Names and addresses that only look local.
  anyWord.map(word => `localhost.${word}`),
  anyWord.map(word => `${word}.localhost`),
  fc.integer({ min: 2, max: 255 }).map(last => `127.0.0.${last}`)
);
const urlTo = (host: fc.Arbitrary<string>, query: fc.Arbitrary<string>) =>
  fc.tuple(fc.constantFrom('postgres', 'postgresql'), anyWord, anyWord, host, anyWord, query).map(([scheme, role, password, at, database, asked]) => `${scheme}://${role}:${password}@${at}:5432/${database}${asked}`);
const verifiedQuery = anyWord.map(file => `?sslmode=verify-full&sslrootcert=/etc/ssl/certs/${file}.crt`);
const anyVerified = urlTo(anyRemoteHost, verifiedQuery);
const anyLocal = urlTo(fc.constantFrom(...LOCAL_HOSTS), fc.constant('?sslmode=disable'));
const anyDatabase = fc.oneof(anyVerified, anyLocal);
const site = fc.record({ DATABASE_URL: anyDatabase, ORIGIN: anyOrigin, SOURCE_COMMIT: anyCommit });

const thrownBy = (run: () => unknown): Error => {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected it to throw');
};

describe('loadWebEnv', () => {
  it('reads a complete environment, and logs at debug when no level is set', async () => {
    await fc.assert(
      fc.property(site, fc.option(anyLevel, { nil: undefined }), (env, level) => {
        expect(loadWebEnv({ ...env, LOG_LEVEL: level })).toEqual({ ...env, LOG_LEVEL: level ?? 'debug' });
      })
    );
  });

  it('takes the name of the header that carries visitor addresses, and refuses an empty or malformed one', async () => {
    const name = fc.stringMatching(/^[A-Za-z0-9-]{1,30}$/);
    const malformed = fc.oneof(fc.string().filter(text => !/^[A-Za-z0-9-]+$/.test(text)), fc.tuple(name, fc.constantFrom(' ', ':', '\n', '_')).map(parts => parts.join('')));
    await fc.assert(
      fc.property(site, name, malformed, (env, header, bad) => {
        expect(loadWebEnv({ ...env, ADDRESS_HEADER: header }).ADDRESS_HEADER).toBe(header);
        expect(() => loadWebEnv({ ...env, ADDRESS_HEADER: bad })).toThrow('ADDRESS_HEADER: must be a header name such as X-Forwarded-For, or left unset');
      })
    );
  });

  it('names every invalid setting in one error', async () => {
    const settings = fc.subarray(['ORIGIN', 'LOG_LEVEL', 'SOURCE_COMMIT'], { minLength: 1 });
    await fc.assert(
      fc.property(site, settings, anyWord.filter(word => word !== 'local' && !LEVELS.includes(word)), (env, bad, value) => {
        const error = thrownBy(() => loadWebEnv({ ...env, ...Object.fromEntries(bad.map(name => [name, value])) })) as ConfigError;
        expect(error).toBeInstanceOf(ConfigError);
        expect(error.name).toBe('ConfigError');
        expect(error.issues.map(issue => issue.split(':')[0])).toEqual(bad);
        expect(error.message).toBe(`Invalid environment: ${error.issues.join('; ')}`);
      })
    );
  });

  it('starts only with a full 40-character hex commit or local as build marker, and says so', async () => {
    const affix = fc.stringMatching(/^[a-z0-9 ]{1,5}$/);
    const other = fc.oneof(
      hex(1, 39),
      hex(41, 80),
      // 40 characters, not all of them hex.
      fc.stringMatching(/^[a-f0-9]{39}[g-z]$/),
      fc.tuple(affix, anyCommit).map(parts => parts.join('')),
      fc.tuple(anyCommit, affix).map(parts => parts.join('')),
      fc.constantFrom('', 'LOCAL', 'Local'),
      fc.string().filter(text => !/^(?:local|[a-fA-F0-9]{40})$/.test(text))
    );
    await fc.assert(
      fc.property(site, anyCommit, other, (env, good, bad) => {
        expect(loadWebEnv({ ...env, SOURCE_COMMIT: good }).SOURCE_COMMIT).toBe(good);
        expect(sourceCommitOf({ SOURCE_COMMIT: good })).toBe(good);
        expect(() => loadWebEnv({ ...env, SOURCE_COMMIT: bad })).toThrow('SOURCE_COMMIT: must be a full GitHub commit SHA or local');
        expect(() => sourceCommitOf({ SOURCE_COMMIT: bad })).toThrow(ConfigError);
        expect(() => loadWebEnv({ ...env, SOURCE_COMMIT: undefined })).toThrow(/^Invalid environment: SOURCE_COMMIT: /);
        expect(() => sourceCommitOf({})).toThrow(ConfigError);
      })
    );
  });

  it('accepts only a bare http or https origin', async () => {
    const scheme = fc.stringMatching(/^[a-z]{1,8}$/).filter(text => text !== 'http' && text !== 'https');
    await fc.assert(
      fc.property(site, fc.webUrl({ withQueryParameters: true, withFragments: true }), anyOrigin, scheme, (env, url, origin, other) => {
        if (new URL(url).origin === url) expect(loadWebEnv({ ...env, ORIGIN: url }).ORIGIN).toBe(url);
        else expect(() => loadWebEnv({ ...env, ORIGIN: url })).toThrow(/ORIGIN: must be a bare origin/);
        expect(() => loadWebEnv({ ...env, ORIGIN: `${origin}/` })).toThrow(/bare origin/);
        for (const refused of [origin.replace(/^https?/, other), origin.replace(/^https?/, `$&x${other}`), `x${origin}`, undefined]) expect(() => loadWebEnv({ ...env, ORIGIN: refused })).toThrow(/ORIGIN/);
      })
    );
  });
});

describe('database URLs', () => {
  const load = (url: string | undefined) => () => loadWebEnv({ DATABASE_URL: url, ORIGIN: 'https://a.example', SOURCE_COMMIT: 'local' });
  const accepted = (url: string) => expect(load(url)().DATABASE_URL).toBe(url);

  it('accepts a verified TLS connection to any host, and a plain one only to this machine', async () => {
    await fc.assert(
      fc.property(anyVerified, anyLocal, urlTo(anyRemoteHost, fc.constant('?sslmode=disable')), (verified, local, plain) => {
        accepted(verified);
        accepted(local);
        expect(load(plain)).toThrow(`DATABASE_URL: ${TLS_RULE}`);
      })
    );
  });

  it('refuses every TLS mode that skips checking the server, and verify-full without a CA file, on any host', async () => {
    const query = fc.oneof(
      fc.constantFrom('', '?sslmode=require', '?sslmode=prefer', '?sslmode=no-verify', '?sslmode=verify-full', '?sslmode=verify-full&sslrootcert='),
      fc.constantFrom('require', 'prefer', 'verify-ca', 'no-verify', 'allow').map(mode => `?sslmode=${mode}&sslrootcert=/ca.crt`),
      anyWord.filter(mode => mode !== 'disable').map(mode => `?sslmode=${mode}`)
    );
    await fc.assert(
      fc.property(urlTo(fc.oneof(anyRemoteHost, fc.constantFrom(...LOCAL_HOSTS)), query), url => {
        expect(load(url)).toThrow(/DATABASE_URL: must use sslmode=verify-full/);
      })
    );
  });

  it('refuses any query setting other than sslmode and sslrootcert, since the driver would let it override what was checked', async () => {
    const known = fc.constantFrom('host', 'hostaddr', 'port', 'user', 'password', 'dbname', 'options', 'uselibpqcompat', 'ssl', 'sslcert', 'sslkey', 'sslnegotiation');
    await fc.assert(
      fc.property(anyDatabase, known, anyWord, anyWord, (url, key, unknown, value) => {
        expect(load(`${url}&${key}=${value}`)).toThrow(`DATABASE_URL: must not set ${key}; only sslmode and sslrootcert are allowed`);
        expect(load(`${url}&x-${unknown}=${value}`)).toThrow('DATABASE_URL: must percent-encode ? in the role and password as %3F');
      })
    );
  });

  it('never repeats part of a password that an unescaped ? pushed into the query', async () => {
    const rest = fc.array(fc.constantFrom('hunter', '=', '&', '-'), { maxLength: 6 }).map(parts => `hunter${parts.join('')}`);
    await fc.assert(
      fc.property(fc.nat(65_535), rest, (start, after) => {
        const { message } = thrownBy(load(`postgres://app:${start}?${after}@db.example/iq`));
        expect(message).toContain('DATABASE_URL: must percent-encode ? in the role and password as %3F');
        expect(message).not.toContain('hunter');
      })
    );
  });

  it('refuses a URL without a role, password or database, or that is not Postgres', async () => {
    await fc.assert(
      fc.property(anyWord, anyWord, anyWord, fc.constantFrom('mysql', 'http', 'postgresqlx', 'xpostgres'), (role, password, database, scheme) => {
        const tail = `@127.0.0.1:5432/${database}?sslmode=disable`;
        accepted(`postgres://${role}:${password}${tail}`);
        for (const who of [role, `:${password}`]) expect(load(`postgres://${who}${tail}`)).toThrow('DATABASE_URL: must name the database role and its password');
        expect(load(`postgres://127.0.0.1:5432/${database}?sslmode=disable`)).toThrow('DATABASE_URL: must name the database role and its password');
        for (const path of ['', '/']) expect(load(`postgres://${role}:${password}@127.0.0.1:5432${path}?sslmode=disable`)).toThrow('DATABASE_URL: must name the database');
        expect(load(`${scheme}://${role}:${password}${tail}`)).toThrow(/DATABASE_URL/);
        expect(load(undefined)).toThrow(/DATABASE_URL/);
      })
    );
  });

  it('refuses a bare % or an escape that is not UTF-8, which the driver could not decode, and takes every other', async () => {
    const broken = fc.constantFrom('%zz', '%off', '%', '%FF', '%C3', '%E2%82');
    const part = fc.string({ unit: 'grapheme', minLength: 1, maxLength: 12 }).filter(text => text !== '.' && text !== '..');
    const urlOf = ([role, password, database]: string[]) => `postgres://${role}:${password}@127.0.0.1/${database}?sslmode=disable`;
    await fc.assert(
      fc.property(fc.tuple(part, part, part), fc.nat(2), broken, anyWord, (parts, at, escape, word) => {
        const escaped = parts.map(encodeURIComponent);
        accepted(urlOf(escaped));
        expect(load(urlOf(escaped.with(at, `${word}${escape}`)))).toThrow('DATABASE_URL: must percent-encode the role, password and database as UTF-8, writing % as %25');
      })
    );
  });

  it('refuses a repeated sslmode or sslrootcert, since the driver would use the last one', async () => {
    await fc.assert(
      fc.property(anyVerified, fc.constantFrom('sslmode', 'sslrootcert'), fc.oneof(anyWord, fc.constantFrom('', 'disable')), (url, key, value) => {
        expect(load(`${url}&${key}=${value}`)).toThrow(`DATABASE_URL: must set ${key} only once`);
      })
    );
  });

  it('validates the migration and setup connections the same way', async () => {
    await fc.assert(
      fc.property(anyVerified, anyLocal, urlTo(anyRemoteHost, fc.constant('?sslmode=require')), fc.option(anyLevel, { nil: undefined }), (verified, local, unverified, level) => {
        const settings = { LOG_LEVEL: level };
        const set = { DATABASE_SETUP_URL: verified, MIGRATION_DATABASE_URL: verified, DATABASE_URL: local };
        const logged = { LOG_LEVEL: level ?? 'debug' };
        expect(loadMigrationEnv({ ...settings, MIGRATION_DATABASE_URL: verified })).toEqual({ ...logged, MIGRATION_DATABASE_URL: verified });
        expect(loadSetupEnv({ ...settings, ...set })).toEqual({ ...logged, ...set });
        expect(() => loadMigrationEnv({ MIGRATION_DATABASE_URL: unverified })).toThrow(/^Invalid environment: MIGRATION_DATABASE_URL: /);
        expect(() => loadMigrationEnv({ MIGRATION_DATABASE_URL: verified, LOG_LEVEL: 'bogus' })).toThrow(/^Invalid environment: LOG_LEVEL: /);
        for (const name of Object.keys(set)) expect(() => loadSetupEnv({ ...set, [name]: unverified })).toThrow(new RegExp(`^Invalid environment: ${name}: `));
        expect(() => loadSetupEnv({})).toThrow(/DATABASE_SETUP_URL.*MIGRATION_DATABASE_URL.*DATABASE_URL/);
      })
    );
  });
});

describe('the settings of the commands', () => {
  it('of an invite are the site and the database, and nothing about the build', async () => {
    await fc.assert(
      fc.property(anyDatabase, anyOrigin, (DATABASE_URL, ORIGIN) => {
        expect(loadInviteEnv({ DATABASE_URL, ORIGIN })).toEqual({ DATABASE_URL, ORIGIN, LOG_LEVEL: 'debug' });
        expect(() => loadInviteEnv({ LOG_LEVEL: 'bogus' })).toThrow(/LOG_LEVEL.*ORIGIN.*DATABASE_URL/);
      })
    );
  });

  it('of the report are the database and nothing else', async () => {
    await fc.assert(
      fc.property(anyDatabase, anyOrigin, (DATABASE_URL, ORIGIN) => {
        expect(loadReportEnv({ DATABASE_URL, ORIGIN })).toEqual({ DATABASE_URL, LOG_LEVEL: 'debug' });
        expect(() => loadReportEnv({ LOG_LEVEL: 'bogus' })).toThrow(/LOG_LEVEL.*DATABASE_URL/);
      })
    );
  });
});

describe('parseEnv', () => {
  it('names nested settings by their dotted path and root problems as (root)', async () => {
    await fc.assert(
      fc.property(anyWord, anyWord, anyWord, (outer, inner, problem) => {
        const schema = z.object({ [outer]: z.object({ [inner]: z.string() }) });
        expect(() => parseEnv(schema, {})).toThrow(new RegExp(`^Invalid environment: ${outer}: `));
        expect(() => parseEnv(schema, { [outer]: {} as unknown as string })).toThrow(`${outer}.${inner}: `);
        expect(() => parseEnv(z.object({}).refine(() => false, problem), {})).toThrow(`(root): ${problem}`);
      })
    );
  });
});

describe('logLevelOf', () => {
  it('returns each pino level, debug when unset, and undefined for anything else', async () => {
    await fc.assert(
      fc.property(anyLevel, fc.string().filter(value => !LEVELS.includes(value)), (level, other) => {
        expect(logLevelOf({ LOG_LEVEL: level })).toBe(level);
        expect(logLevelOf({})).toBe('debug');
        expect(logLevelOf({ LOG_LEVEL: other })).toBeUndefined();
      })
    );
  });
});
