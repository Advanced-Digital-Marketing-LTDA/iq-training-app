import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { forSome } from '../testing/arbitraries.js';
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
const insert = (value: number) => `insert into steps values (${value});`;
const INSERT = insert(1);
const THREE = [CREATE, INSERT, insert(2)];
const MISMATCH = 'The database does not match the migrations folder; not applied as written:';
const anyWord = fc.stringMatching(/^[a-z]{1,12}$/);

/** A database that no migration has run on. */
const reset = () => asOwner('drop schema if exists drizzle cascade; drop table if exists steps, late, newer, deployed, waited, together, rollback_probe');
const appliedCount = async () => (await asOwner('select count(*)::int as count from drizzle.__drizzle_migrations'))[0].count as number;
const exists = async (table: string) => (await asOwner(`select to_regclass('public.${table}') is not null as exists`))[0].exists as boolean;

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
  await reset();
  writeMigrations(THREE);
  await runMigrations(ownerUrl, quiet, folder);
}

describe('runMigrations', () => {
  it('applies pending migrations in order, once each, and says how many are applied', async () => {
    const values = fc.uniqueArray(fc.integer({ min: -1_000_000, max: 1_000_000 }), { minLength: 1, maxLength: 6 });
    await forSome(fc.tuple(values, fc.nat(6)), async ([inserted, pick]) => {
      await reset();
      const all = [CREATE, ...inserted.map(insert)];
      const early = all.slice(0, 1 + (pick % inserted.length));
      writeMigrations(early);
      const first = captureLogs('migrate');
      await runMigrations(ownerUrl, first.logger, folder);
      expect(first.lines().filter(line => line.level === 30)).toMatchObject([
        { msg: 'Applying migrations', migrationsFolder: folder },
        { msg: 'Migrations up to date', applied: early.length }
      ]);

      writeMigrations(all);
      for (const attempt of [1, 2]) {
        const again = captureLogs('migrate');
        await runMigrations(ownerUrl, again.logger, folder);
        expect(again.lines().at(-1), `run ${attempt}`).toMatchObject({ msg: 'Migrations up to date', applied: all.length });
        expect(again.lines().filter(line => Number(line.level) >= 40)).toEqual([]);
        expect(await asOwner('select id from steps order by id')).toEqual(inserted.toSorted((a, b) => a - b).map(id => ({ id })));
      }
    });
  });

  it('fails loudly when the migrations folder is missing', async () => {
    await forSome(anyWord, missing => expect(runMigrations(ownerUrl, captureLogs('migrate').logger, `no-such-${missing}`)).rejects.toThrow("Can't find meta/_journal.json file"));
  });

  it('rolls back every pending migration when one of them fails, and closes its connection', async () => {
    await applyThree();
    await forSome(fc.tuple(fc.nat(3), fc.constantFrom('select 1 / 0;', 'insert into steps values (1);', 'select * from no_such_table;')), async ([before, failing]) => {
      const pending = Array.from({ length: before }, (_, i) => insert(10 + i));
      writeMigrations([...THREE, 'create table rollback_probe (id integer);', ...pending, failing]);
      await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, folder)).rejects.toThrow(failing);
      expect(await exists('rollback_probe')).toBe(false);
      expect(await appliedCount()).toBe(THREE.length);
      expect(await asOwner('select count(*)::int as count from steps')).toEqual([{ count: 2 }]);
      expect(await asOwner("select count(*)::int as count from pg_stat_activity where application_name = 'iqtraining-migrate' and datname = current_database()")).toEqual([{ count: 0 }]);
    });
  });

  // One statement may take 15 seconds and another run may take longer, so the wait must not be one statement.
  it('asks again and again while another run holds the lock, and then applies its migrations', async () => {
    await applyThree();
    writeMigrations([...THREE, 'create table waited (id integer);']);
    const capture = captureLogs('migrate');
    const waits = () => capture.lines().filter(line => line.msg === 'Waiting for another migration run to finish').length;
    const run = await withClient(ownerUrl, quiet, async holder => {
      await holder.query('select pg_advisory_lock($1)', [MIGRATION_LOCK]);
      const started = runMigrations(ownerUrl, capture.logger, folder);
      await vi.waitUntil(() => waits() >= 2, { timeout: 5_000 });
      expect(await exists('waited')).toBe(false);
      return { started };
    });
    await run.started;
    expect(await exists('waited')).toBe(true);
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

  it('applies nothing when a migration that is not newer than the newest applied one was never applied', async () => {
    await applyThree();
    const skipped = fc.constantFrom('create table late (id integer);', INSERT, insert(2));
    await forSome(
      fc.tuple(fc.integer({ min: 1, max: 3_000 }), skipped, fc.integer({ min: 1, max: 3 })),
      async ([time, sql, place]) => {
        writeMigrations([...THREE.toSpliced(place, 0, sql), 'create table newer (id integer);'], [...[1_000, 2_000, 3_000].toSpliced(place, 0, time), 4_000]);
        const capture = captureLogs('migrate');
        await expect(runMigrations(ownerUrl, capture.logger, folder)).rejects.toThrow(MISMATCH);
        expect(capture.lines().some(line => line.msg === 'Migrations up to date')).toBe(false);
        expect(await exists('newer')).toBe(false);
        expect(await appliedCount()).toBe(THREE.length);
      },
      20
    );
  });

  it('fails when an applied migration was edited afterwards, and names it', async () => {
    await applyThree();
    await forSome(fc.tuple(fc.integer({ min: 1, max: 2 }), fc.integer({ min: 3, max: 1_000_000 })), async ([edited, value]) => {
      writeMigrations(THREE.with(edited, insert(value)));
      await expect(runMigrations(ownerUrl, captureLogs('migrate').logger, folder)).rejects.toThrow(`${MISMATCH} 000${edited}_step`);
    });
  });

  it('warns about applied migrations the folder does not have, so an older version can still be deployed', async () => {
    await applyThree();
    await forSome(fc.integer({ min: 1, max: 2 }), async kept => {
      writeMigrations(THREE.slice(0, kept));
      const capture = captureLogs('migrate');
      await runMigrations(ownerUrl, capture.logger, folder);
      expect(capture.lines().filter(line => line.level === 40)).toMatchObject([{ msg: 'The database has applied migrations that this folder does not contain', unknown: THREE.length - kept }]);
      expect(capture.lines().at(-1)).toMatchObject({ msg: 'Migrations up to date', applied: THREE.length });
    });
  });

  it('applies each migration once when several runs start together', { timeout: 60_000 }, async () => {
    await forSome(
      fc.integer({ min: 2, max: 4 }),
      async runs => {
        await applyThree();
        writeMigrations([...THREE, 'select pg_sleep(0.5); create table if not exists together (id integer); insert into together values (1);']);
        await Promise.all(Array.from({ length: runs }, () => runMigrations(ownerUrl, captureLogs('migrate').logger, folder)));
        expect(await asOwner('select id from together')).toEqual([{ id: 1 }]);
        expect(await appliedCount()).toBe(4);
      },
      2
    );
  });
});

describe('migrateOnDeploy', () => {
  const deployed = { ORIGIN: 'https://iq.example.com', SOURCE_COMMIT: 'local', DATABASE_URL: urlFor(setupUrl, app, 'appPassword0000000000000000', database), MIGRATION_DATABASE_URL: ownerUrl };
  const onMain = { ...deployed, COOLIFY_BRANCH: 'main' };

  beforeAll(async () => {
    await applyThree();
    writeMigrations([...THREE, 'create table deployed (id integer);']);
  });

  it('leaves the database alone on every branch but main, even with the owner connection at hand', async () => {
    const lookalike = fc.constantFrom('Main', 'MAIN', 'maintenance', 'fix/main', 'main-2', 'pull/7/head', 'dev');
    const branches = fc.oneof(lookalike, fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 30 }).filter(branch => branch.trim() !== 'main' && branch.trim() !== ''));
    await forSome(
      branches,
      async branch => {
        const capture = captureLogs('migrate');
        await migrateOnDeploy({ ...deployed, COOLIFY_BRANCH: branch }, capture.logger, folder);
        expect(await exists('deployed')).toBe(false);
        expect(capture.lines()).toMatchObject([{ level: 40, msg: 'Migrations not run: only a deploy of main runs them' }]);
      },
      30
    );
  });

  it('fails when the branch is not known', async () => {
    for (const source of [{}, { COOLIFY_BRANCH: '' }]) await expect(migrateOnDeploy({ ...deployed, ...source }, quiet, folder)).rejects.toThrow('Invalid environment: COOLIFY_BRANCH');
    expect(await exists('deployed')).toBe(false);
  });

  it('fails on main without the owner connection, instead of starting on an old database', async () => {
    await expect(migrateOnDeploy({ ...onMain, MIGRATION_DATABASE_URL: undefined }, quiet, folder)).rejects.toThrow('Invalid environment: MIGRATION_DATABASE_URL');
  });

  it('names every bad setting of the web server too, before it changes the database', async () => {
    await forSome(
      fc.tuple(fc.subarray(['ORIGIN', 'DATABASE_URL'] as const, { minLength: 1 }), anyWord, fc.boolean()),
      async ([bad, value, isOwnerMissing]) => {
        const source = { ...onMain, ...Object.fromEntries(bad.map(name => [name, value])), ...(isOwnerMissing ? { MIGRATION_DATABASE_URL: undefined } : {}) };
        const named = [...bad, ...(isOwnerMissing ? ['MIGRATION_DATABASE_URL'] : [])];
        await expect(migrateOnDeploy(source, quiet, folder)).rejects.toThrow(new RegExp(`Invalid environment: .*${named.join('.*')}`, 's'));
        expect(await exists('deployed')).toBe(false);
      },
      20
    );
  });

  it('applies pending migrations on main', async () => {
    await migrateOnDeploy(onMain, quiet, folder);
    expect(await exists('deployed')).toBe(true);
  });
});
