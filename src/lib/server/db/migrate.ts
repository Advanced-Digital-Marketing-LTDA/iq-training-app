import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { sql } from 'drizzle-orm';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Logger } from 'pino';
import { loadDeployEnv, loadProductionDeployEnv } from '../env.js';
import { closingAfter, connect, type Database } from './client.js';

/** The branch whose deploys change the database. */
const PRODUCTION_BRANCH = 'main';

/** Names the Postgres lock that makes migration runs take turns. The number has no meaning of its own. */
export const MIGRATION_LOCK = 4_917_203;

/** How many milliseconds a run waits for another one. */
const LOCK_PATIENCE = 10 * 60_000;

interface AppliedMigration extends Record<string, unknown> {
  hash: string;
  /** The migration's time in the journal, which the driver returns as text. */
  created_at: string;
}

/** Fails when a migration is not applied exactly as it is written. */
function requireApplied(missing: readonly { tag: string }[]): void {
  if (missing.length > 0) throw new Error(`The database does not match the migrations folder; not applied as written: ${missing.map(({ tag }) => tag).join(', ')}`);
}

/** The migrations the database has applied; none when it has never been migrated. */
async function appliedMigrations(db: Database): Promise<AppliedMigration[]> {
  const { rows: [history] } = await db.execute<{ exists: boolean }>(sql`select to_regclass('drizzle.__drizzle_migrations') is not null as exists`);
  if (!history!.exists) return [];
  return (await db.execute<AppliedMigration>(sql`select hash, created_at from drizzle.__drizzle_migrations`)).rows;
}

/**
 * Compares the folder with the migrations the database has applied. `missing` names those it has not applied exactly as
 * they are written now: Drizzle skips a migration older than the newest applied one, and ignores edits to an applied
 * one, both without saying so. `unknown` counts those the folder does not have.
 */
function compare(migrationsFolder: string, applied: readonly AppliedMigration[]): { missing: { tag: string; time: number }[]; unknown: number } {
  const files = readMigrationFiles({ migrationsFolder });
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string; when: number }[] };
  const unmatched = applied.map(row => `${row.created_at} ${row.hash}`);
  const missing = journal.entries.map(({ tag, when }) => ({ tag, time: when })).filter((_, index) => {
    const found = unmatched.indexOf(`${files[index]?.folderMillis} ${files[index]?.hash}`);
    if (found === -1) return true;
    // Each applied migration accounts for one file, so two files with the same SQL need two.
    unmatched.splice(found, 1);
    return false;
  });
  return { missing, unknown: unmatched.length };
}

/** Waits for its turn, and fails when that does not come in time. It asks every second, because one statement that waits is stopped after 15 seconds and another run may take longer. */
async function takeLock(db: Database, logger: Logger, patience: number): Promise<void> {
  const start = performance.now();
  const waitedMs = () => Math.round(performance.now() - start);
  const ask = async () => (await db.execute<{ taken: boolean }>(sql`select pg_try_advisory_lock(${MIGRATION_LOCK}) as taken`)).rows[0]!.taken;
  while (!(await ask())) {
    if (waitedMs() >= patience) throw new Error(`Another migration run still holds the lock after ${patience / 1_000} seconds`);
    logger.info({ waitedMs: waitedMs() }, 'Waiting for another migration run to finish');
    await setTimeout(1_000);
  }
  logger.debug({ waitedMs: waitedMs() }, 'Migration lock taken');
}

/** Applies every pending migration in the folder as the owner role, in order, all in one transaction, and proves the database has applied each one as written. */
export async function runMigrations(url: string, logger: Logger, migrationsFolder: string, lockPatience = LOCK_PATIENCE): Promise<void> {
  const { pool, db } = connect(url, logger, { applicationName: 'iqtraining-migrate', max: 1 });
  await closingAfter(
    url,
    logger,
    async () => {
      logger.info({ migrationsFolder }, 'Applying migrations');
      // Drizzle reads what is applied before its transaction, so two runs at once could apply a migration twice. Closing the connection frees the lock.
      await takeLock(db, logger, lockPatience);
      const before = await appliedMigrations(db);
      const newest = Math.max(...before.map(row => Number(row.created_at)));
      // Drizzle would skip these and still apply the newer ones, so they have to stop the run before it changes anything.
      requireApplied(compare(migrationsFolder, before).missing.filter(({ time }) => time <= newest));
      await migrate(db, { migrationsFolder });
      const rows = await appliedMigrations(db);
      const { missing, unknown } = compare(migrationsFolder, rows);
      requireApplied(missing);
      if (unknown > 0) logger.warn({ unknown }, 'The database has applied migrations that this folder does not contain');
      logger.info({ applied: rows.length }, 'Migrations up to date');
    },
    () => pool.end()
  );
}

/**
 * Runs before the web server each time the container starts. A deploy of main applies the pending migrations. Any other
 * branch leaves the database alone, because Coolify can give a pull request preview the production connection.
 */
export async function migrateOnDeploy(source: Record<string, string | undefined>, logger: Logger, migrationsFolder: string): Promise<void> {
  const branch = loadDeployEnv(source).COOLIFY_BRANCH;
  if (branch !== PRODUCTION_BRANCH) {
    logger.warn({ branch }, 'Migrations not run: only a deploy of main runs them');
    return;
  }
  await runMigrations(loadProductionDeployEnv(source).MIGRATION_DATABASE_URL, logger, migrationsFolder);
}
