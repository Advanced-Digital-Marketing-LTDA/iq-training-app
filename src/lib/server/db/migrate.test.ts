import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, inject, it, onTestFinished, vi } from 'vitest';
import { dropDatabase, urlFor } from '../testing/global-setup.js';
import { captureLogs } from '../testing/log-capture.js';
import { withClient } from './client.js';
import { MIGRATION_LOCK, migrateOnDeploy, runMigrations } from './migrate.js';
import { setupDatabase } from './setup.js';

const quiet = captureLogs('setup').logger;
const setupUrl = inject('setupDatabaseUrl');
const id = randomBytes(4).toString('hex');
const database = `iq_migrate_${id}`;
const owner = `iq_migrate_owner_${id}`;
const app = `iq_migrate_app_${id}`;
const ownerUrl = urlFor(setupUrl, owner, 'ownerPassword00000000000000', database);
const folder = mkdtempSync(join(tmpdir(), 'iq-migrations-'));

/** Writes a migrations folder as drizzle-kit does, one migration for each SQL text, stamped a second apart unless given times. */
function writeMigrations(statements: string[], times = statements.map((_, idx) => 1_000 * (idx + 1))): void {
  const entries = statements.map((sql, idx) => {
    const tag = `000${idx}_step`;
    writeFileSync(join(folder, `${tag}.sql`), sql);
    return { idx, version: '7', when: times[idx], tag, breakpoints: true };
  });
  writeFileSync(join(folder, 'meta', '_journal.json'), JSON.stringify({ version: '7', dialect: 'postgresql', entries }));
}

const asOwner = async (sql: string) => (await withClient(ownerUrl, quiet, client => client.query(sql))).rows;

const CREATE = 'create table steps (id integer primary key);';
const INSERT = 'insert into steps values (1);';

beforeAll(async () => {
  mkdirSync(join(folder, 'meta'));
  await setupDatabase({ setupUrl, migrationUrl: ownerUrl, appUrl: urlFor(setupUrl, app, 'appPassword0000000000000000', database), logger: quiet });
});
afterAll(async () => {
  rmSync(folder, { recursive: true });
  await dropDatabase(setupUrl, database, [app, owner]);
});

/** Brings the database to the three migrations the tests below start from, whether or not an earlier test already has. */
async function applyThree(): Promise<void> {
  writeMigrations([CREATE, INSERT, 'insert into steps values (2);']);
  await runMigrations(ownerUrl, quiet, folder);
}

describe('runMigrations', () => {
  it('applies pending migrations in order, once each, and says how many are applied', async () => {
    writeMigrations([CREATE]);
    const first = captureLogs('migrate');
    await runMigrations(ownerUrl, first.logger, folder);
    expect(first.lines().filter(line => line.level === 30)).toMatchObject([
      { msg: 'Applying migrations', migrationsFolder: folder },
      { msg: 'Migrations up to date', applied: 1 }
    ]);

    writeMigrations([CREATE, INSERT, 'insert into steps values (2);']);
    for (const attempt of [1, 2]) {
      const again = captureLogs('migrate');
      await runMigrations(ownerUrl, again.logger, folder);
      expect(again.lines().at(-1), `run ${attempt}`).toMatchObject({ msg: 'Migrations up to date', applied: 3 });
      expect(await asOwner('select id from steps order by id')).toEqual([{ id: 1 }, { id: 2 }]);
    }
  });

  it('fails loudly when the migrations folder is missing', async () => {
    await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, 'no-such-folder')).rejects.toThrow("Can't find meta/_journal.json file");
  });

  it('rolls back every pending migration when one of them fails, and closes its connection', async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'insert into steps values (2);', 'create table rollback_probe (id integer);', 'select 1 / 0;']);
    await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, folder)).rejects.toThrow('select 1 / 0;');
    expect(await asOwner("select to_regclass('public.rollback_probe') as probe")).toEqual([{ probe: null }]);
    expect(await asOwner('select count(*)::int as count from drizzle.__drizzle_migrations')).toEqual([{ count: 3 }]);
    expect(await asOwner("select count(*)::int as count from pg_stat_activity where application_name = 'iqtraining-migrate' and datname = current_database()")).toEqual([{ count: 0 }]);
  });

  it('fails when a migration is older than one already applied, instead of skipping it and reporting success', async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'create table late (id integer);', 'insert into steps values (2);'], [1_000, 2_000, 2_500, 3_000]);
    const capture = captureLogs('migrate');
    await expect(runMigrations(ownerUrl, capture.logger, folder)).rejects.toThrow('The database does not match the migrations folder; not applied as written: 0002_step');
    expect(capture.lines().some(line => line.msg === 'Migrations up to date')).toBe(false);
  });

  // One statement may take 15 seconds and another run may take longer, so the wait must not be one statement.
  it('asks again and again while another run holds the lock, and then applies its migrations', async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'insert into steps values (2);', 'create table waited (id integer);']);
    onTestFinished(async () => {
      await asOwner('drop table if exists waited; delete from drizzle.__drizzle_migrations where created_at = 4000');
    });
    const waited = async () => (await asOwner("select to_regclass('public.waited') is not null as exists"))[0].exists;
    const capture = captureLogs('migrate');
    const waits = () => capture.lines().filter(line => line.msg === 'Waiting for another migration run to finish').length;
    const run = await withClient(ownerUrl, quiet, async holder => {
      await holder.query('select pg_advisory_lock($1)', [MIGRATION_LOCK]);
      const started = runMigrations(ownerUrl, capture.logger, folder);
      await vi.waitUntil(() => waits() >= 2, { timeout: 5_000 });
      expect(await waited()).toBe(false);
      return { started };
    });
    await run.started;
    expect(await waited()).toBe(true);
    expect(capture.lines().find(line => line.msg === 'Migration lock taken')?.waitedMs).toBeGreaterThanOrEqual(1_000);
    expect(capture.lines().at(-1)).toMatchObject({ msg: 'Migrations up to date', applied: 4 });
  });

  it('fails when the other run never lets go of the lock', async () => {
    await applyThree();
    await withClient(ownerUrl, quiet, async holder => {
      await holder.query('select pg_advisory_lock($1)', [MIGRATION_LOCK]);
      await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, folder, 1_500)).rejects.toThrow('Another migration run still holds the lock after 1.5 seconds');
    });
  });

  it.each([2_500, 3_000])('applies nothing new when an older migration, or one as old as the newest, was never applied: %i', async late => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'create table late (id integer);', 'insert into steps values (2);', 'create table newer (id integer);'], [1_000, 2_000, late, 3_000, 4_000]);
    await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, folder)).rejects.toThrow('The database does not match the migrations folder; not applied as written: 0002_step');
    expect(await asOwner("select to_regclass('public.newer') as newer")).toEqual([{ newer: null }]);
    expect(await asOwner('select count(*)::int as count from drizzle.__drizzle_migrations')).toEqual([{ count: 3 }]);
  });

  it('fails when an applied migration was edited afterwards', async () => {
    await applyThree();
    writeMigrations([CREATE, 'insert into steps values (99);', 'insert into steps values (2);']);
    await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, folder)).rejects.toThrow('The database does not match the migrations folder; not applied as written: 0001_step');
  });

  it('fails when a skipped migration has the same SQL as an applied one', async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'insert into steps values (2);', INSERT], [1_000, 2_000, 3_000, 2_500]);
    await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, folder)).rejects.toThrow('The database does not match the migrations folder; not applied as written: 0003_step');
  });

  it('fails when a skipped migration has the same SQL and time as an applied one', async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'insert into steps values (2);', INSERT], [1_000, 2_000, 3_000, 2_000]);
    await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, folder)).rejects.toThrow('The database does not match the migrations folder; not applied as written: 0003_step');
  });

  it('warns about applied migrations the folder does not have, so an older version can still be deployed', async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT]);
    const capture = captureLogs('migrate');
    await runMigrations(ownerUrl, capture.logger, folder);
    expect(capture.lines().filter(line => line.level === 40)).toMatchObject([{ msg: 'The database has applied migrations that this folder does not contain', unknown: 1 }]);
    expect(capture.lines().at(-1)).toMatchObject({ msg: 'Migrations up to date', applied: 3 });
  });

  it('applies each migration once when two runs start together', async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'insert into steps values (2);', 'select pg_sleep(0.5); create table if not exists together (id integer); insert into together values (1);']);
    onTestFinished(async () => {
      await asOwner('drop table if exists together; delete from drizzle.__drizzle_migrations where created_at = 4000');
    });
    await Promise.all([1, 2].map(() => runMigrations(ownerUrl, captureLogs('migrate').logger, folder)));
    expect(await asOwner('select id from together')).toEqual([{ id: 1 }]);
    expect(await asOwner('select count(*)::int as count from drizzle.__drizzle_migrations')).toEqual([{ count: 4 }]);
  });

  it('gives no warning when the database and the folder match', async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'insert into steps values (2);']);
    const capture = captureLogs('migrate');
    await runMigrations(ownerUrl, capture.logger, folder);
    expect(capture.lines().filter(line => Number(line.level) >= 40)).toEqual([]);
  });
});

describe('migrateOnDeploy', () => {
  const deployed = { ORIGIN: 'https://iq.example.com', SOURCE_COMMIT: 'local', DATABASE_URL: urlFor(setupUrl, app, 'appPassword0000000000000000', database), MIGRATION_DATABASE_URL: ownerUrl };
  const probe = async () => (await asOwner("select to_regclass('public.deployed') is not null as exists"))[0].exists;

  beforeAll(async () => {
    await applyThree();
    writeMigrations([CREATE, INSERT, 'insert into steps values (2);', 'create table deployed (id integer);']);
  });

  it.each(['pull/7/head', 'dev', 'Main', 'maintenance', 'fix/main'])('leaves the database alone on %s, even with the owner connection at hand', async branch => {
    const capture = captureLogs('migrate');
    await migrateOnDeploy({ ...deployed, COOLIFY_BRANCH: branch }, capture.logger, folder);
    expect(await probe()).toBe(false);
    expect(capture.lines()).toMatchObject([{ level: 40, branch, msg: 'Migrations not run: only a deploy of main runs them' }]);
  });

  it.each([{}, { COOLIFY_BRANCH: '' }])('fails when the branch is not known: %j', async source => {
    await expect(migrateOnDeploy({ ...deployed, ...source }, quiet, folder)).rejects.toThrow('Invalid environment: COOLIFY_BRANCH');
    expect(await probe()).toBe(false);
  });

  it('fails on main without the owner connection, instead of starting on an old database', async () => {
    await expect(migrateOnDeploy({ ...deployed, COOLIFY_BRANCH: 'main', MIGRATION_DATABASE_URL: undefined }, quiet, folder)).rejects.toThrow('Invalid environment: MIGRATION_DATABASE_URL');
  });

  it('names every bad setting of the web server too, before it changes the database', async () => {
    const source = { ...deployed, COOLIFY_BRANCH: 'main', ORIGIN: 'nowhere', DATABASE_URL: 'nowhere', MIGRATION_DATABASE_URL: undefined };
    await expect(migrateOnDeploy(source, quiet, folder)).rejects.toThrow(/ORIGIN.* DATABASE_URL.*MIGRATION_DATABASE_URL/);
    for (const name of ['ORIGIN', 'DATABASE_URL']) {
      await expect(migrateOnDeploy({ ...deployed, COOLIFY_BRANCH: 'main', [name]: 'nowhere' }, quiet, folder)).rejects.toThrow(`Invalid environment: ${name}`);
    }
    expect(await probe()).toBe(false);
  });

  it('applies pending migrations on main', async () => {
    await migrateOnDeploy({ ...deployed, COOLIFY_BRANCH: 'main' }, quiet, folder);
    expect(await probe()).toBe(true);
  });
});
