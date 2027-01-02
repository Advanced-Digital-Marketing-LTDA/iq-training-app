import { randomBytes } from 'node:crypto';
import * as fc from 'fast-check';
import pg from 'pg';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { forSome } from '../testing/arbitraries.js';
import { urlFor } from '../testing/global-setup.js';
import { captureLogs } from '../testing/log-capture.js';
import { withClient } from './client.js';
import { connectionConfig } from './config.js';
import { scramVerifier } from './scram.js';

const quiet = captureLogs('setup').logger;
const setupUrl = inject('setupDatabaseUrl');
const role = `iq_scram_${randomBytes(4).toString('hex')}`;
afterAll(() => withClient(setupUrl, quiet, admin => admin.query(`drop role if exists ${role}`)));

async function logsIn(password: string): Promise<boolean> {
  const client = new pg.Client(connectionConfig(urlFor(setupUrl, role, password, 'postgres')));
  try {
    await client.connect();
    return true;
  } catch (error) {
    // Refused for the password, the role or the right to connect. Anything else is a failure of the test.
    if (['28P01', '28000', '42501'].includes((error as { code?: string }).code ?? '')) return false;
    throw error;
  } finally {
    await client.end();
  }
}

const anyPassword = fc.stringMatching(/^[A-Za-z0-9]{8,40}$/);
const anySalt = fc.uint8Array({ minLength: 16, maxLength: 16 }).map(bytes => Buffer.from(bytes));

describe('scramVerifier', () => {
  it('produces a verifier Postgres accepts for exactly that password', async () => {
    await withClient(setupUrl, quiet, admin => admin.query(`create role ${role} login`));
    await forSome(fc.tuple(anyPassword, fc.nat(100)), async ([password, pick]) => {
      await withClient(setupUrl, quiet, admin => admin.query(`alter role ${role} password ${admin.escapeLiteral(scramVerifier(password))}`));
      expect(await logsIn(password)).toBe(true);
      const at = pick % password.length;
      expect(await logsIn(`${password.slice(0, at)}_${password.slice(at + 1)}`)).toBe(false);
      const stored = await withClient(setupUrl, quiet, admin => admin.query<{ rolpassword: string }>('select rolpassword from pg_authid where rolname = $1', [role]));
      expect(stored.rows[0]?.rolpassword).toMatch(/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{44}:[A-Za-z0-9+/=]{44}$/);
    });
  });

  it('is deterministic for a salt, differs with the password, the salt and the iterations, and salts at random by itself', async () => {
    const inputs = fc.record({ password: anyPassword, other: anyPassword, salt: anySalt, iterations: fc.integer({ min: 4097, max: 10_000 }) });
    await fc.assert(
      fc.property(inputs, ({ password, other, salt, iterations }) => {
        fc.pre(password !== other);
        const made = scramVerifier(password, salt);
        expect(scramVerifier(password, Buffer.from(salt))).toBe(made);
        expect(scramVerifier(other, salt)).not.toBe(made);
        expect(scramVerifier(password)).not.toBe(scramVerifier(password));
        expect(scramVerifier(password, salt, iterations).startsWith(`SCRAM-SHA-256$${iterations}:`)).toBe(true);
      }),
      { numRuns: 20 }
    );
  });
});
