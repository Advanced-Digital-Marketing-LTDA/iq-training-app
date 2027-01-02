import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSecretKey, REDACTED, scrub } from './redact.js';

const NAMES = ['password', 'passwd', 'pwd', 'passphrase', 'jwt', 'secret', 'token', 'credential', 'credentials', 'apikey', 'api_key', 'api-key', 'privatekey', 'secretkey', 'accesskey', 'signingkey', 'encryptionkey', 'authorization', 'cookie'];
const inAnyCase = (text: fc.Arbitrary<string>) => fc.tuple(text, fc.array(fc.boolean(), { minLength: 40, maxLength: 40 })).map(([word, capitals]) => [...word].map((letter, i) => (capitals[i] ? letter.toUpperCase() : letter)).join(''));
const anyName = inAnyCase(fc.constantFrom(...NAMES));
const secretKey = fc.tuple(fc.constantFrom('', 'x-', 'db', 'access', 'client_', 'set-'), anyName).map(parts => parts.join(''));
const counter = fc.tuple(fc.constantFrom('password', 'passwd', 'pwd', 'jwt', 'secret', 'token', 'apiKey', 'cookie'), fc.constantFrom('Count', 'Id', 'Name', '_at', 'Length')).map(parts => parts.join(''));
const ordinaryKey = fc.oneof(counter, fc.constantFrom('inputTokens', 'outputTokens', 'maxTokens', 'url', 'status', 'message', 'query', 'publicKey', 'key', 'keyboard'));
const anyWord = fc.stringMatching(/^[a-z]{1,10}$/);
/** A value that no text around it holds by chance. */
const anySecret = fc.stringMatching(/^[A-Za-z0-9]{4,20}$/).map(text => `SECRET-${text}`);

function nest(depth: number, key: string, value: unknown): unknown {
  let current: unknown = { [key]: value };
  for (let i = 0; i < depth; i += 1) current = i % 2 === 0 ? { level: current } : [current];
  return current;
}

/** So many objects and arrays, each inside the one before. */
const chain = (kinds: readonly boolean[], inside: unknown): unknown => kinds.reduceRight((inner, isList) => (isList ? [inner] : { x: inner }), inside);

describe('isSecretKey', () => {
  it('flags credential names, however written, and leaves counters and ordinary fields alone', async () => {
    await fc.assert(
      fc.property(secretKey, ordinaryKey, (secret, ordinary) => {
        expect(isSecretKey(secret)).toBe(true);
        expect(isSecretKey(ordinary)).toBe(false);
      }),
      { numRuns: 500 }
    );
  });
});

/** Text that names no credential and writes none. */
const anyPlainText = fc.string({ unit: 'grapheme' }).filter(text => !/password|passwd|pwd|passphrase|jwt|secret|token|credential|key|authorization|cookie|bearer|basic|:\/\/|\$argon2/i.test(text));

describe('scrub', () => {
  it('never lets a secret value through, at any depth up to the limit', async () => {
    await fc.assert(
      fc.property(secretKey, fc.integer({ min: 0, max: 6 }), fc.string({ minLength: 8 }).map(s => `SECRET-${s}`), (key, depth, secret) => {
        expect(JSON.stringify(scrub(nest(depth, key, secret)))).not.toContain(JSON.stringify(secret).slice(1, -1));
      })
    );
  });

  it('keeps ordinary values unchanged', async () => {
    await fc.assert(
      fc.property(ordinaryKey, fc.integer({ min: 0, max: 6 }), fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), anyPlainText), (key, depth, value) => {
        expect(scrub(nest(depth, key, value))).toEqual(nest(depth, key, value));
        expect(scrub(value)).toBe(value);
      })
    );
  });

  it('removes a password hash that a database error repeats', async () => {
    const base64 = fc.stringMatching(/^[A-Za-z0-9+/]{22,43}$/);
    const hash = fc.tuple(fc.integer({ min: 64, max: 100_000 }), fc.integer({ min: 1, max: 9 }), base64, base64).map(([memory, passes, nonce, key]) => `$argon2id$v=19$m=${memory},t=${passes},p=4$${nonce}$${key}`);
    await fc.assert(
      fc.property(hash, anyWord, (stored, id) => {
        expect(scrub(new Error(`Failed query: update "users"\nparams: ${stored},${id}`))).toMatchObject({ message: `Failed query: update "users"\nparams: ${REDACTED},${id}` });
        expect(scrub({ params: [stored, id] })).toEqual({ params: [REDACTED, id] });
      })
    );
  });

  it('leaves the values of a failed query on the private tables out, however the query names the table', async () => {
    const table = fc.tuple(fc.constantFrom('daily_logs', 'outside_tests'), fc.boolean(), fc.constantFrom('', 'public.'), fc.boolean()).map(([name, isQuoted, schema, isUpper]) => {
      const written = isUpper ? name.toUpperCase() : name;
      return `${schema}${isQuoted ? `"${written}"` : written}`;
    });
    await fc.assert(
      fc.property(table, anyWord, fc.integer({ min: 1000, max: 999_999 }), (named, other, value) => {
        const failed = (from: string) => {
          const query = `select * from ${from} where sleep_minutes = $1`;
          return Object.assign(new Error(`Failed query: ${query}\nparams: ${value}`), { query, params: [value] });
        };
        expect(scrub(failed(named))).toMatchObject({ message: `Failed query: select * from ${named} where sleep_minutes = $1\nparams: ${REDACTED}`, params: REDACTED });
        expect(JSON.stringify(scrub(failed(named)))).not.toContain(String(value));
        expect(scrub(failed(`"${other}_daily_logs_seen"`))).toMatchObject({ params: [value] });
      })
    );
  });

  it('writes dates as ISO times at any depth, and says so when a date is invalid', async () => {
    await fc.assert(
      fc.property(fc.date({ noInvalidDate: true }), date => {
        expect(scrub({ at: date, nested: { list: [date] } })).toEqual({ at: date.toISOString(), nested: { list: [date.toISOString()] } });
        expect(scrub({ at: new Date(Number.NaN), date })).toEqual({ at: 'Invalid Date', date: date.toISOString() });
      })
    );
  });

  it('masks bearer and basic credentials inside strings', async () => {
    const credential = fc.stringMatching(/^[A-Za-z0-9._~+/=-]{4,30}$/);
    await fc.assert(
      fc.property(anyWord, fc.constantFrom('Bearer', 'Basic'), credential, (word, kind, value) => {
        expect(scrub(`${word} with ${kind} ${value}`)).toBe(`${word} with ${kind} ${REDACTED}`);
      })
    );
  });

  it('serialises errors with type, message, stack, own fields and causes, and drops HTTP client transport details', async () => {
    await fc.assert(
      fc.property(anyWord, anyWord, fc.integer({ min: 400, max: 599 }), anySecret, (message, why, status, secret) => {
        const error = Object.assign(new Error(message, { cause: new TypeError(why) }), { status, config: { headers: { authorization: `Bearer ${secret}` } }, request: { path: secret }, response: { data: secret } });
        const out = scrub(error) as Record<string, unknown>;
        expect(out).toMatchObject({ type: 'Error', message, status, config: REDACTED, request: REDACTED, response: REDACTED, cause: { type: 'TypeError', message: why } });
        expect(out.stack).toBe(error.stack);
        expect(JSON.stringify(out)).not.toContain(secret);
        // Only errors carry client internals.
        expect(scrub({ request: { path: message }, response: status })).toEqual({ request: { path: message }, response: status });
        expect(Object.keys(scrub(new Error(message)) as object)).not.toContain('cause');
      })
    );
  });

  it('keeps eight levels of nested objects and lists, and truncates deeper ones', async () => {
    await fc.assert(
      fc.property(fc.array(fc.boolean(), { maxLength: 20 }), kinds => {
        const out = JSON.stringify(scrub(chain(kinds, 1)));
        expect(out.includes('[truncated]')).toBe(kinds.length > 8);
      })
    );
  });

  it('marks a cycle, wherever it leads back to, instead of recursing forever', async () => {
    await fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 7 }), fc.nat(6), (kinds, pick) => {
        const containers: (unknown[] | Record<string, unknown>)[] = kinds.map(isList => (isList ? [] : {}));
        const put = (into: unknown[] | Record<string, unknown>, value: unknown) => (Array.isArray(into) ? into.push(value) : (into.x = value));
        containers.forEach((container, i) => put(container, containers[i + 1] ?? containers[pick % containers.length]));
        expect(scrub(containers[0])).toEqual(chain(kinds, '[circular]'));
      })
    );
    const error = new Error('outer');
    error.cause = error;
    expect(scrub(error)).toMatchObject({ message: 'outer', cause: '[circular]' });
  });

  it('writes a value logged twice in full both times', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.record({ id: fc.integer() }), fc.array(fc.integer())), shared => {
        expect(scrub({ a: shared, b: shared, list: [shared, shared] })).toEqual({ a: shared, b: shared, list: [shared, shared] });
      })
    );
  });

  it('masks the password in any URL inside a string and keeps the rest', async () => {
    const scheme = fc.constantFrom('postgres', 'postgresql', 'https', 'redis');
    const password = fc.string({ minLength: 1, unit: 'grapheme' }).filter(text => !/[\s/]/.test(text));
    await fc.assert(
      fc.property(scheme, anyWord, password, anyWord, anyWord, (protocol, user, secret, name, path) => {
        const host = `${name}.internal`;
        expect(scrub(`connect ${protocol}://${user}:${secret}@${host}:5432/${path} failed`)).toBe(`connect ${protocol}://${user}:${REDACTED}@${host}:5432/${path} failed`);
        for (const clean of [`${protocol}://${user}@${host}/${path}`, `${protocol}://${host}/${user}:${path}@c`]) expect(scrub(clean)).toBe(clean);
      })
    );
    await fc.assert(
      fc.property(fc.string({ minLength: 1, unit: 'grapheme' }), secret => {
        const url = new URL('postgres://app@db/cs');
        url.password = encodeURIComponent(secret);
        expect(String(scrub(`failed: ${url.href}`))).toBe(`failed: postgres://app:${REDACTED}@db/cs`);
      })
    );
  });

  it('never lets the value of a credential written as name=value or name: value through', async () => {
    const quoted = fc.string({ minLength: 1 }).map(text => JSON.stringify(`SECRET-${text}`));
    const bare = fc.string({ minLength: 1 }).filter(text => !/[\s\\]/.test(text)).map(text => `SECRET-${text}`);
    await fc.assert(
      fc.property(anyName, fc.constantFrom('=', ' = ', ':', ': '), fc.oneof(quoted, bare), (key, separator, secret) => {
        expect(scrub(`login failed for ${key}${separator}${secret}`)).toBe(`login failed for ${key}${separator}${REDACTED}`);
      })
    );
  });

  it('masks only the value of a credential inside a string and keeps the text around it', async () => {
    const name = fc.constantFrom('password', 'passwd', 'token', 'secret', 'apiKey');
    const words = fc.array(anyWord, { minLength: 2, maxLength: 3 });
    const value = fc.oneof(anySecret, words.map(parts => `'${parts.join(' ')}'`), words.map(parts => parts.join('\\ ')), words.map(parts => JSON.stringify(parts.join('" '))));
    await fc.assert(
      fc.property(name, value, words, (key, secret, parts) => {
        const user = parts[0]!;
        expect(scrub(`host=db ${key}=${secret} user=${user}`)).toBe(`host=db ${key}=${REDACTED} user=${user}`);
        expect(scrub(`{"${key}":${JSON.stringify(parts.join('" '))},"user":"${user}"}`)).toBe(`{"${key}":${REDACTED},"user":"${user}"}`);
        expect(scrub(`body cut off: {"${key}":"${parts.join(' ')}`)).toBe(`body cut off: {"${key}":${REDACTED}`);
        expect(scrub(`{"url":"http://db:80","${key}":"p@ss ${user}"}`)).toBe(`{"url":"http://db:80","${key}":${REDACTED}}`);
        const out = JSON.stringify(scrub(new Error(`refused ${key}=${secret}`)));
        expect(out).toContain(`refused ${key}=${REDACTED}`);
        expect(out).not.toContain(parts[1]!.length > 4 ? ` ${parts[1]}` : 'SECRET-');
      })
    );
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

  it('masks every value Postgres repeats from a key with a credential column, however it ends, and no other key', async () => {
    const column = fc.constantFrom('email', 'user_id', 'id', 'week');
    const credential = fc.constantFrom('token', 'password', '"apiKey"', 'clientSecret');
    const value = fc.array(fc.oneof(anySecret, fc.constantFrom('(or)', '\n', 'two words')), { minLength: 1, maxLength: 4 }).map(parts => `SECRET ${parts.join(' ')}`);
    const end = fc.constantFrom(' already exists.', ' is not present in table "users".', ' is still referenced from table "users".', '');
    await fc.assert(
      fc.property(column, credential, fc.boolean(), value, end, (other, secret, isFirst, values, ending) => {
        const columns = (isFirst ? [secret, other] : [other, secret]).join(', ');
        const out = String(scrub(`Key (${other})=(5) already exists. Key (${columns})=(${values})${ending}`));
        expect(out).toBe(`Key (${other})=(5) already exists. Key (${columns})=${REDACTED}${ending}`);
        expect(scrub(`Key (${other}, id)=(${values})${ending}`)).toBe(`Key (${other}, id)=(${values})${ending}`);
      })
    );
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

  it('writes 10,000 objects of a value that links to itself many times over, then says the rest is left out', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 10, max: 14 }), size => {
        const linked: Record<string, unknown>[] = Array.from({ length: size }, (_, id) => ({ id }));
        for (const from of linked) for (const [index, to] of linked.entries()) from[`link${index}`] = to;
        const out = scrub(linked) as Record<string, unknown>[];
        const objectsIn = (value: unknown): number => (typeof value === 'object' && value !== null ? 1 + Object.values(value).reduce<number>((sum, inner) => sum + objectsIn(inner), 0) : 0);
        expect(objectsIn(out)).toBe(10_000);
        expect(out[0]).toMatchObject({ id: 0, link0: '[circular]' });
        expect(out.at(-1)).toBe('[truncated]');
      }),
      { numRuns: 3 }
    );
  });

  it('masks a whole cookie or authorization header line, whatever its parts', async () => {
    const parts = fc.array(anySecret, { minLength: 1, maxLength: 4 });
    await fc.assert(
      fc.property(inAnyCase(fc.constantFrom('cookie', 'authorization')), parts, fc.constantFrom('; ', ' ', '=', '"; '), anyWord, (header, secrets, join, host) => {
        expect(scrub(`${header}: ${secrets.join(join)}\nHost: ${host}`)).toBe(`${header}: ${REDACTED}\nHost: ${host}`);
        expect(scrub(`{"${header}":"${secrets.join(' ')}","user":"${host}"}`)).toBe(`{"${header}":${REDACTED},"user":"${host}"}`);
      })
    );
  });

  it('keeps text that names a credential without giving its value', async () => {
    const words = fc.array(anyWord, { maxLength: 4 }).map(parts => parts.join(' '));
    await fc.assert(
      fc.property(fc.constantFrom('password', 'token', 'secret', 'cookie', 'authorization'), words, words, fc.constantFrom('', ';', '}', '=', ':\n', 'Count: 7'), (name, before, after, mark) => {
        const text = mark === '=' || mark === ':\n' ? `${before} ${name}${mark}` : `${before} ${name}${mark} ${after}`;
        expect(scrub(text)).toBe(text);
      })
    );
  });

  it('keeps every error inside an AggregateError, scrubbed like the rest', async () => {
    await fc.assert(
      fc.property(fc.array(fc.record({ message: anyWord, secret: anySecret }), { minLength: 1, maxLength: 5 }), failures => {
        const failed = new AggregateError(failures.map(({ message, secret }) => new Error(`${message} postgres://app:${secret}@db/iq`)), '');
        expect(scrub(failed)).toMatchObject({ errors: failures.map(({ message }) => ({ message: `${message} postgres://app:${REDACTED}@db/iq` })) });
      })
    );
  });
});
