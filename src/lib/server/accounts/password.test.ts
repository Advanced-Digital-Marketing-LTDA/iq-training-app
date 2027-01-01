import { argon2Sync } from 'node:crypto';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { anyPassword } from '../testing/arbitraries.js';
import { hashPassword, isPassword, passwordProblem } from './password.js';

const anyEmail = fc.stringMatching(/^[a-z]{1,10}@[a-z]{1,10}\.com$/);
/** This many characters, with enough different ones from 5 characters on. */
const letters = (count: number, from: number) => 'abcdefghijklmnopqrstuvwxyz'.repeat(200).slice(from, from + count);
const TOO_SHORT = 'Use at least 15 characters';

describe('a password', () => {
  it('has 15 to 1,000 characters', async () => {
    const length = fc.oneof(fc.nat(2000), fc.constantFrom(14, 15, 1000, 1001));
    await fc.assert(
      fc.property(length, fc.nat(25), anyEmail, (count, from, email) => {
        const expected = count < 15 ? TOO_SHORT : count > 1000 ? 'Use at most 1,000 characters' : null;
        expect(passwordProblem(letters(count, from), email)).toBe(expected);
      }),
      { numRuns: 500 }
    );
  });

  it('is counted in characters as people see them, however they are stored', async () => {
    // Each emoji is two units long in JavaScript, and an accent stored apart from its letter is not a character of its own.
    const character = fc.constantFrom('😀', '🎈', '🚀', '🌵', '🍋', 'e\u0301', 'a\u0301', 'n\u0303', 'b', 'c', 'd', 'f');
    await fc.assert(
      fc.property(fc.array(character, { minLength: 15, maxLength: 15 }), fc.integer({ min: 1, max: 14 }), anyEmail, (characters, short, email) => {
        expect(passwordProblem(characters.slice(0, short).join(''), email)).toBe(TOO_SHORT);
        expect(passwordProblem(`${characters.join('')}vwxyz`, email)).toBeNull();
      })
    );
  });

  it('is not one that is easy to guess: the email address, or a few characters over and over', async () => {
    const repeated = fc.tuple(fc.uniqueArray(fc.constantFrom(...'abcdefgh'), { minLength: 1, maxLength: 6 }), fc.integer({ min: 15, max: 60 })).map(([few, count]) => ({ different: few.length, password: few.join('').repeat(60).slice(0, count) }));
    await fc.assert(
      fc.property(anyEmail, fc.boolean(), fc.stringMatching(/^ {0,3}$/), repeated, (email, isCapital, space, { different, password }) => {
        expect(passwordProblem(`${space}${isCapital ? email.toUpperCase() : email}${space}`, email)).toBe('Use something other than your email address');
        expect(passwordProblem(password, email)).toBe(different < 5 ? 'Use at least 5 different characters' : null);
      })
    );
  });
});

/** A hash in the usual text form, made with settings that the app itself may not use. */
function hashedWith(password: string, { memory, passes, parallelism }: { memory: number; passes: number; parallelism: number }, nonce: Uint8Array): string {
  const key = argon2Sync('argon2id', { message: password.normalize('NFC'), nonce, tagLength: 32, memory, passes, parallelism });
  const [salt, hash] = [Buffer.from(nonce), key].map(bytes => bytes.toString('base64').replaceAll('=', ''));
  return `$argon2id$v=19$m=${memory},t=${passes},p=${parallelism}$${salt}$${hash}`;
}

describe('a password hash', () => {
  it('matches its own password and no other', async () => {
    await fc.assert(
      fc.asyncProperty(fc.string({ minLength: 1, maxLength: 40 }), fc.string({ minLength: 1, maxLength: 40 }), async (password, other) => {
        fc.pre(password.normalize('NFC') !== other.normalize('NFC'));
        const hash = await hashPassword(password);
        expect(await isPassword(password, hash)).toBe(true);
        expect(await isPassword(other, hash)).toBe(false);
      }),
      { numRuns: 10 }
    );
  }, 30_000);

  it('is different each time, and records Argon2id with 64 MiB, 3 passes and 4 lanes', async () => {
    await fc.assert(
      fc.asyncProperty(anyPassword, async password => {
        const [one, two] = await Promise.all([hashPassword(password), hashPassword(password)]);
        expect(one).not.toBe(two);
        expect(one).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
      }),
      { numRuns: 3 }
    );
  }, 30_000);

  it('matches the password however its accents are stored', async () => {
    const accented = fc.string({ unit: fc.constantFrom('é', 'á', 'ñ', 'ü', 'ô', 'a', ' '), minLength: 1, maxLength: 20 });
    await fc.assert(
      fc.asyncProperty(accented, async password => {
        expect(await isPassword(password.normalize('NFD'), await hashPassword(password.normalize('NFC')))).toBe(true);
      }),
      { numRuns: 5 }
    );
  }, 30_000);

  it('is checked with the settings it records, so they can be raised later', async () => {
    const settings = fc.record({ memory: fc.integer({ min: 64, max: 4096 }), passes: fc.integer({ min: 1, max: 4 }), parallelism: fc.integer({ min: 1, max: 4 }) });
    await fc.assert(
      fc.asyncProperty(anyPassword, anyPassword, settings, fc.uint8Array({ minLength: 16, maxLength: 32 }), async (password, other, used, nonce) => {
        fc.pre(password.normalize('NFC') !== other.normalize('NFC'));
        const hash = hashedWith(password, used, nonce);
        expect(await isPassword(password, hash)).toBe(true);
        expect(await isPassword(other, hash)).toBe(false);
      }),
      { numRuns: 20 }
    );
  });

  it('fails loudly when it can’t be read', async () => {
    const real = hashedWith('a password of this test', { memory: 64, passes: 1, parallelism: 1 }, new Uint8Array(16));
    const cut = fc.nat(real.length - 1).map(end => real.slice(0, end));
    const unreadable = fc.oneof(fc.string(), cut, fc.constantFrom('argon2i', 'argon2d', 'scrypt').map(name => real.replace('argon2id', name)));
    await fc.assert(
      fc.asyncProperty(unreadable, async bad => {
        await expect(isPassword('anything', bad)).rejects.toThrow('The stored password hash can’t be read');
      })
    );
  });
});
