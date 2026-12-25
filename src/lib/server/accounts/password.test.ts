import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { hashPassword, isPassword, passwordProblem } from './password.js';

const EMAIL = 'someone@example.com';
const letters = (count: number) => 'abcdefghijklmnopqrstuvwxyz'.repeat(100).slice(0, count);

describe('a password', () => {
  it('has 15 to 1,000 characters', () => {
    expect(passwordProblem(letters(14), EMAIL)).toBe('Use at least 15 characters');
    expect(passwordProblem(letters(15), EMAIL)).toBeNull();
    expect(passwordProblem(letters(1000), EMAIL)).toBeNull();
    expect(passwordProblem(letters(1001), EMAIL)).toBe('Use at most 1,000 characters');
  });

  it('is counted in characters as people see them, however they are stored', () => {
    // Each of these is two units long in JavaScript.
    expect(passwordProblem('😀🎈🚀🌵🍋🐙🎲'.repeat(2), EMAIL)).toBe('Use at least 15 characters');
    // An accent stored apart from its letter is not a character of its own.
    expect(passwordProblem('e\u0301abcdefghijklm', EMAIL)).toBe('Use at least 15 characters');
  });

  it('is not one that is easy to guess: the email address, or a few characters over and over', () => {
    expect(passwordProblem(' Someone@Example.com', EMAIL)).toBe('Use something other than your email address');
    expect(passwordProblem('abcdabcdabcdabcd', EMAIL)).toBe('Use at least 5 different characters');
    expect(passwordProblem('abcdeabcdeabcde', EMAIL)).toBeNull();
  });
});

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
    const [one, two] = await Promise.all([hashPassword('the same password'), hashPassword('the same password')]);
    expect(one).not.toBe(two);
    expect(one).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
  });

  it('matches the password however its accents are stored', async () => {
    expect(await isPassword('cafe\u0301', await hashPassword('caf\u00e9'))).toBe(true);
  });

  it('is checked with the settings it records, so they can be raised later', async () => {
    // Made with Python's argon2-cffi: PasswordHasher(time_cost=2, memory_cost=19456, parallelism=1).hash('correct horse battery', salt=b'0123456789abcdef')
    const elsewhere = '$argon2id$v=19$m=19456,t=2,p=1$MDEyMzQ1Njc4OWFiY2RlZg$69I7qCjDTsQwhQqFvpQJiqEI0lGQvxC84fXE0Ktxca4';
    expect(await isPassword('correct horse battery', elsewhere)).toBe(true);
    expect(await isPassword('correct horse batterz', elsewhere)).toBe(false);
  });

  it.each(['', 'plain', '$argon2i$v=19$m=65536,t=3,p=4$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', '$argon2id$v=19$m=65536,t=3,p=4$AAAAAAAAAAAAAAAAAAAAAA$'])('fails loudly when it can’t be read: %s', async bad => {
    await expect(isPassword('anything', bad)).rejects.toThrow('The stored password hash can’t be read');
  });
});
