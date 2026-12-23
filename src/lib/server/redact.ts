/** Names of request headers that hold credentials in more than one word. */
const SECRET_HEADER = 'authorization|cookie';
/** Every other name of a credential or session secret. Names may start with more, such as accessToken or x-api-key. */
const SECRET_NAME = 'password|passwd|secret|token|credentials?|(?:api|private|secret|access|signing|encryption)[-_]?key';
/** Keys whose values are secret, matched case-insensitively at any depth. */
const SECRET_KEY = new RegExp(`(?:${SECRET_NAME}|${SECRET_HEADER})$`, 'i');
/** What stands between a name and its value in name=value, "name": "value" and Key (name)=(value). */
const SEPARATOR = String.raw`["')]?[ \t]*[=:][ \t]*`;
/** A quoted value, up to the end of the text when it was cut off before the closing quote. */
const QUOTED = String.raw`"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?`;
/** A credential written inside text. A bare value ends at a space that is not escaped, and a header's at the end of its line. */
const NAMED_SECRET = new RegExp(String.raw`((?:${SECRET_NAME})${SEPARATOR})(?:${QUOTED}|(?:\\.|[^\s\\])+)`, 'gi');
const NAMED_HEADER = new RegExp(String.raw`((?:${SECRET_HEADER})${SEPARATOR})(?:${QUOTED}|[^\r\n]+)`, 'gi');
/** Parts of HTTP client errors that carry request headers and bodies. */
const TRANSPORT_KEYS = new Set(['config', 'request', 'response']);
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g;
/** The password in a URL's user info, such as postgres://role:password@host, up to the last @ before the host. */
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]*:)[^\s/]*@/gi;
const MAX_DEPTH = 8;

export const REDACTED = '[redacted]';

export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

function scrubText(text: string): string {
  return text
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(URL_PASSWORD, `$1${REDACTED}@`)
    .replace(NAMED_HEADER, `$1${REDACTED}`)
    .replace(NAMED_SECRET, `$1${REDACTED}`);
}

/** Returns a copy safe to log: secret-named keys and credentials inside text are replaced, cycles and depth are bounded. */
export function scrub(value: unknown, depth = 0, parents: readonly object[] = []): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  if (parents.includes(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  const path = [...parents, value];
  if (Array.isArray(value)) return value.map(item => scrub(item, depth + 1, path));
  const source = value instanceof Error ? errorFields(value) : (value as Record<string, unknown>);
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(source)) {
    if (isSecretKey(key)) out[key] = REDACTED;
    else if (value instanceof Error && TRANSPORT_KEYS.has(key)) out[key] = REDACTED;
    else out[key] = scrub(inner, depth + 1, path);
  }
  return out;
}

function errorFields(error: Error): Record<string, unknown> {
  const fields: Record<string, unknown> = { type: error.constructor.name, message: error.message, stack: error.stack };
  for (const [key, inner] of Object.entries(error)) fields[key] = inner;
  // Node throws one when every address of a host fails; its errors are not enumerable.
  if (error instanceof AggregateError) fields.errors = error.errors;
  if (error.cause !== undefined) fields.cause = error.cause;
  return fields;
}
