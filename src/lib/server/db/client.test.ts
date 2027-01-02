import { randomBytes } from 'node:crypto';
import { connect as connectSocket, createServer, type Socket } from 'node:net';
import * as fc from 'fast-check';
import { describe, expect, inject, it } from 'vitest';
import { forSome } from '../testing/arbitraries.js';
import { urlFor } from '../testing/global-setup.js';
import { captureLogs } from '../testing/log-capture.js';
import { closingAfter, connect, withClient } from './client.js';
import { checkDatabase } from './health.js';

const quiet = captureLogs('setup').logger;
const anyName = fc.stringMatching(/^[a-z][a-z0-9-]{0,30}$/);

describe('connect', () => {
  it('names the connection, cancels slow statements after 15 seconds and logs each new connection', async () => {
    await forSome(anyName, async applicationName => {
      const capture = captureLogs();
      const { pool } = connect(inject('databaseUrl'), capture.logger, { applicationName });
      try {
        const { rows } = await pool.query<{ name: string; timeout: string }>("select current_setting('application_name') as name, current_setting('statement_timeout') as timeout");
        expect(rows).toEqual([{ name: applicationName, timeout: '15s' }]);
        expect(capture.lines()).toMatchObject([{ level: 20, msg: 'Database connection opened', applicationName }]);
      } finally {
        await pool.end();
      }
    });
  });

  it('holds at most the given number of connections', async () => {
    await forSome(fc.tuple(fc.integer({ min: 1, max: 4 }), fc.integer({ min: 1, max: 6 })), async ([max, more]) => {
      const { pool } = connect(inject('databaseUrl'), captureLogs().logger, { applicationName: 'iqtraining-client-test', max });
      try {
        await Promise.all(Array.from({ length: max + more }, () => pool.query('select pg_sleep(0.05)')));
        expect(pool.totalCount).toBe(max);
      } finally {
        await pool.end();
      }
    });
  });

  it('uses ten connections unless told otherwise, and closes idle ones after 30 seconds', async () => {
    const { pool } = connect(inject('databaseUrl'), captureLogs().logger, { applicationName: 'iqtraining-client-test' });
    expect(pool.options).toMatchObject({ max: 10, idleTimeoutMillis: 30_000 });
    await pool.end();
  });

  it('logs an idle connection the server kills at error, and keeps working', async () => {
    const capture = captureLogs();
    const { pool } = connect(inject('databaseUrl'), capture.logger, { applicationName: 'iqtraining-client-test' });
    try {
      const pid = (await pool.query<{ pid: number }>('select pg_backend_pid() as pid')).rows[0]?.pid;
      await withClient(inject('setupDatabaseUrl'), quiet, admin => admin.query('select pg_terminate_backend($1)', [pid]));
      await expect.poll(() => capture.lines().some(line => line.msg === 'Idle database connection failed and was discarded')).toBe(true);
      expect(capture.lines().find(line => line.level === 50)).toMatchObject({ applicationName: 'iqtraining-client-test', err: { message: expect.stringMatching(/terminat|ECONNRESET/) } });
      expect((await pool.query('select 1 as n')).rows).toEqual([{ n: 1 }]);
    } finally {
      await pool.end();
    }
  });

  it('gives up on a server that accepts the connection but never answers, after 5 seconds', { timeout: 10_000 }, async () => {
    const sockets: Socket[] = [];
    const silent = createServer(socket => sockets.push(socket));
    await new Promise<void>(resolve => silent.listen(0, '127.0.0.1', resolve));
    const address = silent.address();
    if (address === null || typeof address === 'string') throw new Error('test server has no port');
    const url = `postgres://app:secret@127.0.0.1:${address.port}/iq?sslmode=disable`;
    const { pool } = connect(url, captureLogs().logger, { applicationName: 'iqtraining-client-test' });
    const capture = captureLogs();
    const started = Date.now();
    try {
      const results = await Promise.allSettled([checkDatabase(pool), withClient(url, capture.logger, async () => 'connected')]);
      for (const result of results) expect(result).toMatchObject({ status: 'rejected', reason: { message: expect.stringMatching(/timeout/i) } });
      expect(capture.lines()).toMatchObject([{ level: 20, msg: 'Connecting to the database', host: `127.0.0.1:${address.port}`, database: 'iq', role: 'app' }]);
      expect(Date.now() - started).toBeGreaterThanOrEqual(4_900);
      expect(Date.now() - started).toBeLessThan(8_000);
    } finally {
      await pool.end();
      for (const socket of sockets) socket.destroy();
      silent.close();
    }
  });

  it('fails a query after 20 seconds when an open connection stops answering, and replaces that connection', { timeout: 30_000 }, async () => {
    const target = new URL(inject('databaseUrl'));
    let blackhole = false;
    const sockets: Socket[] = [];
    const proxy = createServer(client => {
      const upstream = connectSocket(Number(target.port || 5432), target.hostname);
      sockets.push(client, upstream);
      client.on('data', chunk => { if (!blackhole) upstream.write(chunk); });
      upstream.on('data', chunk => { if (!blackhole) client.write(chunk); });
      client.on('close', () => upstream.destroy());
      upstream.on('close', () => client.destroy());
      client.on('error', () => upstream.destroy());
      upstream.on('error', () => client.destroy());
    });
    await new Promise<void>(resolve => proxy.listen(0, '127.0.0.1', resolve));
    const address = proxy.address();
    if (address === null || typeof address === 'string') throw new Error('test proxy has no port');
    const proxied = new URL(target);
    proxied.host = `127.0.0.1:${address.port}`;
    const capture = captureLogs();
    const { pool } = connect(proxied.href, capture.logger, { applicationName: 'iqtraining-client-test', max: 1 });
    try {
      await pool.query('select 1');
      blackhole = true;
      const started = Date.now();
      await expect(pool.query('select 1')).rejects.toThrow('Query read timeout');
      expect(Date.now() - started).toBeGreaterThanOrEqual(19_900);
      expect(Date.now() - started).toBeLessThan(25_000);
      blackhole = false;
      expect((await pool.query('select 1 as n')).rows).toEqual([{ n: 1 }]);
      expect(capture.lines().filter(line => line.msg === 'Database connection opened')).toHaveLength(2);
    } finally {
      await pool.end();
      for (const socket of sockets) socket.destroy();
      proxy.close();
    }
  });

  it('connects with a password made of URL-reserved characters', async () => {
    const setupUrl = inject('setupDatabaseUrl');
    const reserved = fc.string({ unit: fc.constantFrom(...`@:/?#[]!$&'()*+,;=% "<>\\^\`{|}~abc123`), minLength: 1, maxLength: 30 });
    const role = `iq_reserved_${randomBytes(4).toString('hex')}`;
    await withClient(setupUrl, quiet, admin => admin.query(`create role ${role} login`));
    try {
      await forSome(reserved, async password => {
        await withClient(setupUrl, quiet, admin => admin.query(`alter role ${role} password ${admin.escapeLiteral(password)}`));
        const url = new URL(urlFor(setupUrl, role, 'placeholder', 'postgres'));
        url.password = encodeURIComponent(password);
        const { pool } = connect(url.href, captureLogs().logger, { applicationName: 'iqtraining-client-test' });
        try {
          expect((await pool.query<{ role: string }>('select current_user as role')).rows).toEqual([{ role }]);
        } finally {
          await pool.end();
        }
      });
    } finally {
      await withClient(setupUrl, quiet, admin => admin.query(`drop role ${role}`));
    }
  });
});

describe('closingAfter', () => {
  const url = 'postgres://app:hunter2hunter2@db:5432/cs?sslmode=disable';
  const anyFailure = fc.stringMatching(/^[a-z ]{1,30}$/);
  const fails = (message: string) => async () => {
    throw new Error(message);
  };

  it('returns the work result and closes afterwards', async () => {
    await forSome(fc.anything(), async value => {
      const order: string[] = [];
      const result = await closingAfter(url, quiet, async () => (order.push('work'), value), async () => void order.push('close'));
      expect(result).toBe(value);
      expect(order).toEqual(['work', 'close']);
    }, 50);
  });

  it('throws the work error, not a close error, and logs the close error at warn without the password', async () => {
    await forSome(fc.tuple(anyFailure, anyFailure.map(message => `close: ${message}`)), async ([failed, closing]) => {
      const capture = captureLogs();
      await expect(closingAfter(url, capture.logger, fails(failed), fails(closing))).rejects.toThrow(failed);
      expect(capture.lines()).toMatchObject([{ level: 40, msg: 'Closing the database connection failed after an earlier error', host: 'db:5432', database: 'cs', role: 'app', err: { message: closing } }]);
      expect(capture.raw()).not.toContain('hunter2');
    }, 30);
  });

  it('throws a close error when the work succeeded, and still closes when it failed', async () => {
    await forSome(anyFailure, async message => {
      await expect(closingAfter(url, quiet, async () => 1, fails(message))).rejects.toThrow(message);
      let closed = false;
      await expect(closingAfter(url, quiet, fails(message), async () => void (closed = true))).rejects.toThrow(message);
      expect(closed).toBe(true);
    }, 30);
  });
});
