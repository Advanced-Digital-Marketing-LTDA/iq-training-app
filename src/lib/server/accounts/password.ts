import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const FEWEST_CHARACTERS = 15;
const MOST_CHARACTERS = 1000;
const FEWEST_DIFFERENT = 5;

const derive = promisify(argon2);
/** Memory in KiB. */
const SETTINGS = { memory: 64 * 1024, passes: 3, parallelism: 4 };
const HASH = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=(\d+)\$([A-Za-z0-9+/]{22,})\$([A-Za-z0-9+/]{43})$/;

/** One way to write the text, whichever way the keyboard put its accents together. */
const inOneForm = (password: string) => password.normalize('NFC');

const charactersOf = (password: string) => [...inOneForm(password)];

/** Whether it is longer than any password an account can have. */
export const isTooLong = (password: string): boolean => charactersOf(password).length > MOST_CHARACTERS;

/** Why this password can't be used for the account, in words for the user, or null when it can. */
export function passwordProblem(password: string, email: string): string | null {
  const characters = charactersOf(password);
  if (password.trim().toLowerCase() === email) return 'Use something other than your email address';
  if (characters.length < FEWEST_CHARACTERS) return `Use at least ${FEWEST_CHARACTERS} characters`;
  if (isTooLong(password)) return `Use at most ${MOST_CHARACTERS.toLocaleString('en-US')} characters`;
  if (new Set(characters).size < FEWEST_DIFFERENT) return `Use at least ${FEWEST_DIFFERENT} different characters`;
  return null;
}

const withoutPadding = (bytes: Buffer) => bytes.toString('base64').replaceAll('=', '');

/** Argon2id with a new salt, in the usual text form, which records the settings. */
export async function hashPassword(password: string): Promise<string> {
  const nonce = randomBytes(16);
  const key = await derive('argon2id', { message: inOneForm(password), nonce, tagLength: 32, ...SETTINGS });
  return `$argon2id$v=19$m=${SETTINGS.memory},t=${SETTINGS.passes},p=${SETTINGS.parallelism}$${withoutPadding(nonce)}$${withoutPadding(key)}`;
}

/** Whether the hash was made from this password. */
export async function isPassword(password: string, hash: string): Promise<boolean> {
  const parts = HASH.exec(hash);
  if (!parts) throw new Error('The stored password hash can’t be read');
  const [memory, passes, parallelism] = parts.slice(1, 4).map(Number) as [number, number, number];
  const [nonce, key] = parts.slice(4).map(text => Buffer.from(text, 'base64')) as [Buffer, Buffer];
  return timingSafeEqual(key, await derive('argon2id', { message: inOneForm(password), nonce, tagLength: key.length, memory, passes, parallelism }));
}
