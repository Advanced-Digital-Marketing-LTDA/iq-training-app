import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Logger } from 'pino';
import { closingAfter, connect } from './client.js';

interface AppliedMigration {
  hash: string;
  /** The migration's time in the journal, which the driver returns as text. */
  created_at: string;
}

/**
 * Compares the folder with the migrations the database has applied. `missing` names those it has not applied exactly as
 * they are written now: Drizzle skips a migration older than the newest applied one, and ignores edits to an applied
 * one, both without saying so. `unknown` counts those the folder does not have.
 */
function compare(migrationsFolder: string, applied: readonly AppliedMigration[]): { missing: string[]; unknown: number } {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: { tag: string }[] };
  const files = readMigrationFiles({ migrationsFolder });
  const unmatched = applied.map(row => `${row.created_at} ${row.hash}`);
  const missing = journal.entries.map(entry => entry.tag).filter((_, index) => {
    const found = unmatched.indexOf(`${files[index]?.folderMillis} ${files[index]?.hash}`);
    if (found === -1) return true;
    // Each applied migration accounts for one file, so two files with the same SQL need two.
    unmatched.splice(found, 1);
    return false;
  });
  return { missing, unknown: unmatched.length };
}

/** Applies every pending migration in the folder as the owner role, in order, all in one transaction, and proves the database has applied each one as written. */
export async function runMigrations(url: string, logger: Logger, migrationsFolder: string): Promise<void> {
  const { pool, db } = connect(url, logger, { applicationName: 'iqtraining-migrate', max: 1 });
  await closingAfter(
    url,
    logger,
    async () => {
      logger.info({ migrationsFolder }, 'Applying migrations');
      await migrate(db, { migrationsFolder });
      const { rows } = await pool.query<AppliedMigration>('select hash, created_at from drizzle.__drizzle_migrations');
      const { missing, unknown } = compare(migrationsFolder, rows);
      if (missing.length > 0) throw new Error(`The database does not match the migrations folder; not applied as written: ${missing.join(', ')}`);
      if (unknown > 0) logger.warn({ unknown }, 'The database has applied migrations that this folder does not contain');
      logger.info({ applied: rows.length }, 'Migrations up to date');
    },
    () => pool.end()
  );
}
