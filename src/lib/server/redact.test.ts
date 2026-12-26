import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSecretKey, REDACTED, scrub } from './redact.js';

const secretKeys = ['password', 'Password', 'apiKey', 'api_key', 'x-api-key', 'token', 'accessToken', 'authorization', 'Authorization', 'cookie', 'set-cookie', 'clientSecret', 'privateKey', 'private_key', 'private-key', 'secretKey', 'secret_key', 'SECRET-KEY', 'accessKey', 'encryption_key', 'signingKey', 'passwd', 'dbPwd', 'passphrase', 'jwt', 'credential', 'credentials'];
const safeKeys = ['inputTokens', 'outputTokens', 'tokenCount', 'url', 'status', 'message', 'query', 'maxTokens', 'publicKey', 'key', 'keyboard'];

function nest(depth: number, key: string, value: unknown): unknown {
  let current: unknown = { [key]: value };
  for (let i = 0; i < depth; i += 1) current = i % 2 === 0 ? { level: current } : [current];
  return current;
}

describe('isSecretKey', () => {
  it('flags credential names and leaves counters and ordinary fields alone', () => {
    for (const key of secretKeys) expect(isSecretKey(key)).toBe(true);
    for (const key of safeKeys) expect(isSecretKey(key)).toBe(false);
  });
});

describe('scrub', () => {
  it('never lets a secret value through, at any depth up to the limit', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...secretKeys), fc.integer({ min: 0, max: 6 }), fc.string({ minLength: 8 }).map(s => `SECRET-${s}`), (key, depth, secret) => {
        expect(JSON.stringify(scrub(nest(depth, key, secret)))).not.toContain(secret);
      })
    );
  });

  it('removes a password hash that a database error repeats', () => {
    const hash = '$argon2id$v=19$m=65536,t=3,p=4$MDEyMzQ1Njc4OWFiY2RlZg$69I7qCjDTsQwhQqFvpQJiqEI0lGQvxC84fXE0Ktxca4';
    expect(scrub(new Error(`Failed query: update "users"\nparams: ${hash},some-id`))).toMatchObject({ message: 'Failed query: update "users"\nparams: [redacted],some-id' });
    expect(scrub({ params: [hash, 'some-id'] })).toEqual({ params: ['[redacted]', 'some-id'] });
  });

  it('leaves the values of a failed query on the private tables out, however the query names the table', () => {
    for (const table of ['"outside_tests"', '"daily_logs"', 'daily_logs', 'public.daily_logs', 'DAILY_LOGS']) {
      const query = `select * from ${table} where sleep_minutes = $1`;
      const error = Object.assign(new Error(`Failed query: ${query}\nparams: 7531`), { query, params: [7531] });
      expect(scrub(error)).toMatchObject({ message: `Failed query: ${query}\nparams: ${REDACTED}`, params: REDACTED, query });
      expect(JSON.stringify(scrub(error))).not.toContain('7531');
    }
    const query = 'select * from "my_daily_logs_seen" where id = $1';
    expect(scrub(Object.assign(new Error('Failed'), { query, params: [7531] }))).toMatchObject({ params: [7531] });
  });

  it('keeps ordinary values unchanged', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...safeKeys), fc.integer({ min: 0, max: 6 }), fc.oneof(fc.integer(), fc.string().filter(s => !/(Bearer|Basic)\s/.test(s))), (key, depth, value) => {
        expect(scrub(nest(depth, key, value))).toEqual(nest(depth, key, value));
      })
    );
  });

  it('writes dates as ISO times at any depth, and says so when a date is invalid', async () => {
    await fc.assert(
      fc.property(fc.date({ noInvalidDate: true }), date => {
        expect(scrub({ at: date, nested: { list: [date] } })).toEqual({ at: date.toISOString(), nested: { list: [date.toISOString()] } });
      })
    );
    expect(scrub({ at: new Date(Number.NaN) })).toEqual({ at: 'Invalid Date' });
  });

  it('masks bearer and basic credentials inside strings', () => {
    expect(scrub('call failed with Bearer abc.def-123 and Basic dXNlcjpwYXNz')).toBe(`call failed with Bearer ${REDACTED} and Basic ${REDACTED}`);
  });

  it('serialises errors with type, message, stack, own fields and causes, and drops HTTP client transport details', () => {
    const cause = new TypeError('socket hang up');
    const error = Object.assign(new Error('provider failed', { cause }), {
      status: 502,
      config: { headers: { authorization: 'Bearer leaked' } },
      request: { path: '/x' },
      response: { data: 'body' }
    });
    const out = scrub(error) as Record<string, unknown>;
    expect(out.type).toBe('Error');
    expect(out.message).toBe('provider failed');
    expect(out.stack).toBe(error.stack);
    expect(out.status).toBe(502);
    expect(out.config).toBe(REDACTED);
    expect(out.request).toBe(REDACTED);
    expect(out.response).toBe(REDACTED);
    expect((out.cause as Record<string, unknown>).type).toBe('TypeError');
    expect((out.cause as Record<string, unknown>).message).toBe('socket hang up');
    expect(JSON.stringify(out)).not.toContain('leaked');
  });

  it('keeps transport-named fields on plain objects, since only errors carry client internals', () => {
    expect(scrub({ request: { path: '/a' }, response: 200 })).toEqual({ request: { path: '/a' }, response: 200 });
  });

  it('marks cycles and stops at the depth limit instead of recursing forever', () => {
    const loop: Record<string, unknown> = { name: 'loop' };
    loop.self = loop;
    expect(scrub(loop)).toEqual({ name: 'loop', self: '[circular]' });
    expect(JSON.stringify(scrub(nest(12, 'x', 1)))).toContain('[truncated]');
    expect(JSON.stringify(scrub(nest(7, 'x', 1)))).not.toContain('[truncated]');
  });

  it('writes a value logged twice in full both times', () => {
    const shared = { id: 1 };
    expect(scrub({ a: shared, b: shared, list: [shared, shared] })).toEqual({ a: shared, b: shared, list: [shared, shared] });
    const repeated = [1, 2];
    expect(scrub([repeated, repeated])).toEqual([repeated, repeated]);
  });

  it('marks a cycle that runs through an array or an error', () => {
    const list: unknown[] = [];
    list.push(list);
    expect(scrub(list)).toEqual(['[circular]']);
    const error = new Error('outer');
    error.cause = error;
    expect(scrub(error)).toMatchObject({ message: 'outer', cause: '[circular]' });
  });

  it('keeps eight levels of nested objects and truncates the ninth', () => {
    const objects = (depth: number): unknown => (depth === 0 ? 1 : { x: objects(depth - 1) });
    expect(JSON.stringify(scrub(objects(8)))).not.toContain('[truncated]');
    expect(JSON.stringify(scrub(objects(9)))).toContain('[truncated]');
  });

  it('adds no cause to an error that has none', () => {
    expect(Object.keys(scrub(new Error('alone')) as object)).not.toContain('cause');
  });

  it('masks the password in any URL inside a string and keeps the rest', async () => {
    expect(scrub('connect postgres://app:s3cr%40t@db:5432/cs?sslmode=disable failed')).toBe('connect postgres://app:[redacted]@db:5432/cs?sslmode=disable failed');
    expect(scrub('postgresql://owner:pw@a/x and https://u:p@b.example/y')).toBe('postgresql://owner:[redacted]@a/x and https://u:[redacted]@b.example/y');
    expect(scrub('https://b.example/a:b@c')).toBe('https://b.example/a:b@c');
    expect(scrub('postgres://app@db/cs')).toBe('postgres://app@db/cs');
    expect(scrub('postgres://app:p@ss@word@db:5432/cs')).toBe('postgres://app:[redacted]@db:5432/cs');
    await fc.assert(
      fc.property(fc.string({ minLength: 1, unit: 'grapheme' }).filter(password => !/[\s/]/.test(password)), password => {
        expect(scrub(`postgres://app:${password}@db/cs`)).toBe('postgres://app:[redacted]@db/cs');
      })
    );
    await fc.assert(
      fc.property(fc.string({ minLength: 1, unit: 'grapheme' }), password => {
        const url = new URL('postgres://app@db/cs');
        url.password = encodeURIComponent(password);
        expect(String(scrub(`failed: ${url.href}`))).toBe('failed: postgres://app:[redacted]@db/cs');
      })
    );
  });

  it('never lets the value of a credential written as name=value or name: value through', async () => {
    const quoted = fc.string({ minLength: 1 }).map(text => JSON.stringify(`SECRET-${text}`));
    const bare = fc.string({ minLength: 1 }).filter(text => !/[\s\\]/.test(text)).map(text => `SECRET-${text}`);
    await fc.assert(
      fc.property(fc.constantFrom(...secretKeys), fc.constantFrom('=', ' = ', ':', ': '), fc.oneof(quoted, bare), (key, separator, secret) => {
        expect(scrub(`login failed for ${key}${separator}${secret}`)).toBe(`login failed for ${key}${separator}${REDACTED}`);
      })
    );
  });

  it('masks only the value of a credential inside a string and keeps the text around it', () => {
    expect(scrub('host=db password=hunter2 user=app')).toBe('host=db password=[redacted] user=app');
    expect(scrub("password='two words' user=app")).toBe('password=[redacted] user=app');
    expect(scrub(String.raw`password=two\ words user=app`)).toBe('password=[redacted] user=app');
    expect(scrub(String.raw`{"password":"a \"b\" c","user":"app"}`)).toBe('{"password":[redacted],"user":"app"}');
    expect(scrub('body cut off: {"password":"two wor')).toBe('body cut off: {"password":[redacted]');
    expect(scrub('Key (token)=(abc) already exists.')).toBe('Key (token)=[redacted] already exists.');
  });

  it('masks a credential inside JSON that was written into another JSON text, at any nesting', async () => {
    await fc.assert(
      fc.property(fc.constantFrom('password', 'authorization'), fc.string().map(text => `SECRET ${text} SECRET`), fc.integer({ min: 1, max: 3 }), (key, secret, nesting) => {
        const wrap = (value: string): string => {
          let text = JSON.stringify({ [key]: value, user: 'app' });
          for (let level = 1; level < nesting; level += 1) text = JSON.stringify({ body: text });
          return text;
        };
        const out = String(scrub(wrap(secret)));
        expect(out).not.toContain('SECRET');
        expect(out).toContain('app');
      })
    );
  });

  it('masks every value Postgres repeats from a key with a credential column, and no other key', () => {
    expect(scrub('Key (token, user_id)=(abc, 5) already exists.')).toBe('Key (token, user_id)=[redacted] already exists.');
    expect(scrub('Key (email, token)=(a@b.c, two words) already exists.')).toBe('Key (email, token)=[redacted] already exists.');
    expect(scrub('Key (token)=(two (or) three words')).toBe('Key (token)=[redacted]');
    expect(scrub('Key (email, user_id)=(a@b.c, 5) already exists.')).toBe('Key (email, user_id)=(a@b.c, 5) already exists.');
  });

  it('masks a Postgres key value that spans lines', () => {
    expect(scrub('Key (token)=(abc\ndef) already exists.')).toBe('Key (token)=[redacted] already exists.');
    expect(scrub('Key (token)=(abc\ndef')).toBe('Key (token)=[redacted]');
  });

  it('masks a credential column written after another key, or in quotes', () => {
    expect(scrub('Key (email)=(a@b.c) already exists. Key (token, id)=(abc, 5) already exists.')).toBe('Key (email)=(a@b.c) already exists. Key (token, id)=[redacted] already exists.');
    expect(scrub('Key (id, "apiKey", email)=(5, abc, a@b.c) already exists.')).toBe('Key (id, "apiKey", email)=[redacted] already exists.');
  });

  it('masks a whole password after a URL with a port, even one holding an @', () => {
    expect(scrub('{"url":"http://db:80","password":"p@ss word"}')).toBe('{"url":"http://db:80","password":[redacted]}');
  });

  it('scrubs long hostile text without slowing down, and still masks only the credentials in it', () => {
    const unchanged = (text: string) => text;
    const cases: [piece: string, expected: (text: string, count: number) => string][] = [
      ['a.', unchanged],
      ['a://b:', unchanged],
      ['password', unchanged],
      ['Key (', unchanged],
      ['Key (a)=(', unchanged],
      ['Key (token)=(', () => `Key (token)=${REDACTED}`],
      ['cookie:"', () => `cookie:${REDACTED}`],
      // The quote that opens every second value closes the one before it.
      ['password=\\"', (_, count) => `password=${REDACTED}`.repeat(count / 2)],
      ['Bearer ', (_, count) => `Bearer ${REDACTED} `.repeat(count / 2)]
    ];
    for (const [piece, expected] of cases) {
      const count = 2 * Math.ceil(50_000 / piece.length);
      const text = piece.repeat(count);
      const started = performance.now();
      const out = scrub(text);
      expect(performance.now() - started, piece).toBeLessThan(500);
      expect(out === expected(text, count), piece).toBe(true);
    }
  });

  it('writes 10,000 objects of a value that links to itself many times over, then says the rest is left out', () => {
    const linked: Record<string, unknown>[] = Array.from({ length: 12 }, (_, id) => ({ id }));
    for (const from of linked) for (const [index, to] of linked.entries()) from[`link${index}`] = to;
    const out = scrub(linked) as Record<string, unknown>[];
    const objectsIn = (value: unknown): number => (typeof value === 'object' && value !== null ? 1 + Object.values(value).reduce<number>((sum, inner) => sum + objectsIn(inner), 0) : 0);
    expect(objectsIn(out)).toBe(10_000);
    expect(out[0]).toMatchObject({ id: 0, link0: '[circular]', link1: { id: 1, link0: '[circular]', link1: '[circular]' } });
    expect(out.at(-1)).toBe('[truncated]');
  });

  it('masks a whole cookie or authorization header line, whatever its parts', () => {
    expect(scrub('Cookie: a=1; b=2\nHost: x')).toBe('Cookie: [redacted]\nHost: x');
    expect(scrub('Cookie: "a"; sid=abc')).toBe('Cookie: [redacted]');
    expect(scrub('Authorization: Token abc def\nHost: x')).toBe('Authorization: [redacted]\nHost: x');
    expect(scrub('{"authorization":"Token abc def","user":"app"}')).toBe('{"authorization":[redacted],"user":"app"}');
  });

  it('keeps text that names a credential without giving its value', () => {
    for (const text of ['must name the role and its password', 'Unexpected token } in JSON', 'must not set password; only sslmode', 'inputTokens=5 tokenCount: 7', 'password=', 'password:\nnext line']) {
      expect(scrub(text)).toBe(text);
    }
  });

  it('masks credentials in the message and stack of an error', () => {
    const out = JSON.stringify(scrub(new Error('refused password=hunter2')));
    expect(out).toContain('refused password=[redacted]');
    expect(out).not.toContain('hunter2');
  });

  it('passes primitives through', () => {
    expect(scrub(null)).toBeNull();
    expect(scrub(42)).toBe(42);
    expect(scrub(undefined)).toBeUndefined();
  });

  it('keeps every error inside an AggregateError, scrubbed like the rest', () => {
    const failed = new AggregateError([new Error('connect ECONNREFUSED ::1:5432'), new Error('refused postgres://app:hunter2hunter2@db/iq')], '');
    expect(scrub(failed)).toMatchObject({ errors: [{ message: 'connect ECONNREFUSED ::1:5432' }, { message: 'refused postgres://app:[redacted]@db/iq' }] });
  });
});
