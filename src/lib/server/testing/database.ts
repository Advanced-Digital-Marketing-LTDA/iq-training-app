import { sql } from 'drizzle-orm';
import type * as fc from 'fast-check';
import { expect, inject } from 'vitest';
import { connect, type Connection, type Transaction } from '../db/client.js';
import { forSome } from './arbitraries.js';
import { captureLogs } from './log-capture.js';

/** A pool on this run's test database as the app role, the same role the web server uses. */
export function appConnection(): Connection & { logs: ReturnType<typeof captureLogs> } {
  const logs = captureLogs();
  return { ...connect(inject('databaseUrl'), logs.logger, { applicationName: 'iqtraining-test', max: 2 }), logs };
}

/** Resolves once a query like this waits for a lock that the transaction holds. Watched from a connection of its own, since a transaction keeps seeing the activity as it first found it. */
export async function untilWaiting(holder: Transaction, query: string): Promise<void> {
  const { rows } = await holder.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const { pool, db } = appConnection();
  try {
    await expect.poll(() => db.execute(sql`select 1 from pg_stat_activity where ${rows[0]!.pid} = any(pg_blocking_pids(pid)) and query like ${query}`).then(({ rowCount }) => rowCount)).toBe(1);
  } finally {
    await pool.end();
  }
}

/** Each generated change to a row that could be stored breaks this rule of the database. */
export const refusesEach = <T>(insert: (change: T) => PromiseLike<unknown>, changes: fc.Arbitrary<T>, constraint: string) =>
  forSome(changes, change => expect(insert(change)).rejects.toMatchObject({ cause: { constraint } }), 20);

/** A pool on the same database as the owner role, which runs migrations. */
export function ownerConnection(): Connection {
  return connect(inject('migrationDatabaseUrl'), captureLogs().logger, { applicationName: 'iqtraining-test-owner', max: 1 });
}

/** A URL on the test server's port 1, where nothing listens, for testing connection failures. */
export function unreachableUrl(): string {
  const url = new URL(inject('databaseUrl'));
  url.port = '1';
  return url.href;
}
