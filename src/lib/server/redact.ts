/** Names of request headers that hold credentials in more than one word. */
const SECRET_HEADER = 'authorization|cookie';
/** Every other name of a credential or session secret. Names may start with more, such as accessToken or x-api-key. */
const SECRET_NAME = 'password|passwd|pwd|passphrase|jwt|secret|token|credentials?|(?:api|private|secret|access|signing|encryption)[-_]?key';
/** Keys whose values are secret, matched case-insensitively at any depth. */
const SECRET_KEY = new RegExp(`(?:${SECRET_NAME}|${SECRET_HEADER})$`, 'i');
/** What stands between a name and its value in name=value, "name": "value" and \"name\":\"value\". */
const SEPARATOR = String.raw`[\\"')]*[ \t]*[=:][ \t]*`;
/** A quoted value, up to the end of the text when it was cut off before the closing quote. `after` is what must follow that quote. */
const quoted = (after = '') => String.raw`"(?:\\[\s\S]|[^"\\])*(?:"${after}|$)|'(?:\\[\s\S]|[^'\\])*(?:'${after}|$)`;
/** A quoted value in JSON that was itself written into JSON, so that its quotes are escaped. Longer escapes inside it belong to the value. */
const NESTED = String.raw`(?<escape>\\+)"[\s\S]*?(?:(?<!\\)\k<escape>"|$)`;
/** A quoted value that is all of its field, unlike a cookie whose first part alone is quoted. */
const WHOLE_QUOTED = quoted(String.raw`(?=[ \t]*(?:[,}\]]|$))`);
/** A credential written inside text. A bare value ends at a space that is not escaped, and a header's at the end of its line. */
const NAMED_SECRET = new RegExp(String.raw`((?:${SECRET_NAME})${SEPARATOR})(?:${NESTED}|${quoted()}|(?:\\.|[^\s\\])+)`, 'gi');
const NAMED_HEADER = new RegExp(String.raw`((?:${SECRET_HEADER})${SEPARATOR})(?:${NESTED}|${WHOLE_QUOTED}|[^\r\n]+)`, 'gi');
/**
 * A Postgres constraint error that names a credential column, such as Key (token, id)=(abc, 5) already exists. Values can
 * span lines. Without the words that end one, the text was cut off and the rest of it is values.
 */
const POSTGRES_KEY = new RegExp(
  String.raw`(Key \((?=[^()]*(?:${SECRET_NAME}|${SECRET_HEADER})"?[,)])[^()]*\)=)\((?:[\s\S]*\)(?= (?:already exists|is not present|is still referenced|conflicts with))|[\s\S]*)`,
  'gi'
);
/** Parts of HTTP client errors that carry request headers and bodies. */
const TRANSPORT_KEYS = new Set(['config', 'request', 'response']);
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/g;
/** The password in a URL's user info, such as postgres://role:password@host, up to the last @ before the host. */
const URL_PASSWORD = /(:\/\/[^\s:/@]*:)[^\s/]*@/g;
/** A stored password hash, which a failed query repeats among its values. */
const PASSWORD_HASH = /\$argon2id\$[A-Za-z0-9+/=,$]*?p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+/g;
/** Tables with values that are nobody else's business. An error on one is logged without them. */
const PRIVATE_TABLES = ['daily_logs', 'outside_tests'];
const PRIVATE_QUERY = new RegExp(String.raw`\b(?:${PRIVATE_TABLES.join('|')})\b`, 'i');
/** The values of a failed query, which end its message. */
const QUERY_VALUES = /\nparams: [\s\S]*?(?=\n {4}at |$)/g;
const MAX_DEPTH = 8;
/** Objects one log line may hold. Objects that all link to each other would otherwise be written again along every path. */
const MAX_OBJECTS = 10_000;

export const REDACTED = '[redacted]';

export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(key);
}

function scrubText(text: string): string {
  return text
    .replace(POSTGRES_KEY, `$1${REDACTED}`)
    .replace(PASSWORD_HASH, REDACTED)
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(NAMED_HEADER, `$1${REDACTED}`)
    .replace(NAMED_SECRET, `$1${REDACTED}`)
    // Last, because it reads up to an @ that may be in the next value.
    .replace(URL_PASSWORD, `$1${REDACTED}@`);
}

/** Returns a copy safe to log: secret-named keys and credentials inside text are replaced, cycles, depth and size are bounded. */
export function scrub(value: unknown): unknown {
  return scrubWithin(value, [], { objects: MAX_OBJECTS });
}

function scrubWithin(value: unknown, parents: readonly object[], left: { objects: number }): unknown {
  if (typeof value === 'string') return scrubText(value);
  if (value === null || typeof value !== 'object') return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  if (parents.includes(value)) return '[circular]';
  if (parents.length >= MAX_DEPTH || left.objects === 0) return '[truncated]';
  left.objects -= 1;
  const path = [...parents, value];
  if (Array.isArray(value)) return value.map(item => scrubWithin(item, path, left));
  const source = value instanceof Error ? errorFields(value) : (value as Record<string, unknown>);
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(source)) {
    if (isSecretKey(key)) out[key] = REDACTED;
    else if (value instanceof Error && TRANSPORT_KEYS.has(key)) out[key] = REDACTED;
    else out[key] = scrubWithin(inner, path, left);
  }
  return out;
}

function errorFields(error: Error): Record<string, unknown> {
  const fields: Record<string, unknown> = { type: error.constructor.name, message: error.message, stack: error.stack };
  for (const [key, inner] of Object.entries(error)) fields[key] = inner;
  // Node throws one when every address of a host fails; its errors are not enumerable.
  if (error instanceof AggregateError) fields.errors = error.errors;
  if (error.cause !== undefined) fields.cause = error.cause;
  if (typeof fields.query === 'string' && PRIVATE_QUERY.test(fields.query)) {
    for (const name of ['message', 'stack']) fields[name] = String(fields[name]).replace(QUERY_VALUES, `\nparams: ${REDACTED}`);
    fields.params = REDACTED;
  }
  // Postgres repeats the whole row that it refused.
  if (PRIVATE_TABLES.some(table => table === fields.table)) fields.detail = REDACTED;
  return fields;
}
