import { EventEmitter } from 'node:events';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { createLogger, installProcessHandlers, type Service } from './log.js';
import { captureLogs } from './testing/log-capture.js';

const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;
const anyService = fc.constantFrom<Service>('web', 'migrate', 'setup', 'invite', 'report');
const anyWords = fc.stringMatching(/^[a-z][a-z ]{0,30}$/);
/** A value that no other part of a log line holds by chance. */
const anySecret = fc.stringMatching(/^[A-Za-z0-9]{8,30}$/).map(text => `SECRET-${text}`);

describe('createLogger', () => {
  it('writes JSON lines with service, ISO time, level, fields and message', async () => {
    await fc.assert(
      fc.property(anyService, fc.constantFrom(...LEVELS), anyWords, fc.integer(), (service, level, message, jobs) => {
        const { logger, lines } = captureLogs(service);
        logger[level]({ jobs }, message);
        const [line] = lines();
        expect(line).toMatchObject({ level: 10 * (LEVELS.indexOf(level) + 1), service, jobs, msg: message });
        expect(new Date(String(line?.time)).toISOString()).toBe(line?.time);
      })
    );
  });

  it('drops the lines below the configured level', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...LEVELS), configured => {
        const { logger, lines } = captureLogs('web', { LOG_LEVEL: configured });
        for (const level of LEVELS) logger[level](level);
        expect(lines().map(line => line.msg)).toEqual(LEVELS.slice(LEVELS.indexOf(configured)));
      })
    );
  });

  it('logs at debug when no level is set, and everything when it is invalid, so nothing is lost before startup validation stops the process', async () => {
    await fc.assert(
      fc.property(anyService, fc.string().filter(level => !(LEVELS as readonly string[]).includes(level)), (service, invalid) => {
        expect(createLogger(service, undefined, {}).level).toBe('debug');
        expect(createLogger(service, undefined, { LOG_LEVEL: invalid }).level).toBe('trace');
      })
    );
  });

  it('keeps the fields of every logger it descends from, and scrubs the secrets of all of them and of each line', async () => {
    const generation = fc.record({ id: anyWords, secret: anySecret, key: fc.constantFrom('apiKey', 'token', 'password', 'cookie', 'authorization') });
    await fc.assert(
      fc.property(fc.array(generation, { minLength: 1, maxLength: 4 }), anySecret, (generations, last) => {
        const { logger, lines, raw } = captureLogs();
        const child = generations.reduce((parent, { id, secret, key }, i) => parent.child({ [`id${i}`]: id, [key]: secret }), logger);
        child.info({ req: { headers: { authorization: `Bearer ${last}` } } }, 'deep');
        expect(lines()[0]).toMatchObject({ service: 'web', msg: 'deep', ...Object.fromEntries(generations.map(({ id }, i) => [`id${i}`, id])) });
        for (const secret of [...generations.map(each => each.secret), last]) expect(raw()).not.toContain(secret);
        expect(raw()).toContain('[redacted]');
      })
    );
  });

  it('writes errors with stack and the whole cause chain', async () => {
    await fc.assert(
      fc.property(fc.array(anyWords, { minLength: 1, maxLength: 5 }), messages => {
        const { logger, lines } = captureLogs();
        logger.error({ err: messages.reduceRight<Error | undefined>((cause, message) => new RangeError(message, { cause }), undefined) }, 'failed');
        let written = lines()[0]?.err as Record<string, unknown> | undefined;
        for (const message of messages) {
          expect(written).toMatchObject({ type: 'RangeError', message });
          expect(String(written?.stack)).toContain(message);
          written = written?.cause as Record<string, unknown> | undefined;
        }
        expect(written).toBeUndefined();
      })
    );
  });
});

describe('installProcessHandlers', () => {
  function setup() {
    const target = new EventEmitter();
    const exits: number[] = [];
    const capture = captureLogs();
    installProcessHandlers({ logger: capture.logger, target, exit: code => exits.push(code) });
    return { target, exits, ...capture };
  }

  it('logs what escaped as fatal with where it came from and exits with 1', async () => {
    await fc.assert(
      fc.property(anyWords, message => {
        for (const [event, said] of [['unhandledRejection', 'Unhandled promise rejection'], ['uncaughtException', 'Uncaught exception']] as const) {
          const { target, exits, lines } = setup();
          target.emit(event, new Error(message), event);
          expect(exits).toEqual([1]);
          expect(lines()[0]).toMatchObject({ level: 60, origin: event, msg: said, err: { message } });
        }
      })
    );
  });

  it('logs process warnings and keeps running', async () => {
    await fc.assert(
      fc.property(fc.array(anyWords, { minLength: 1, maxLength: 5 }), messages => {
        const { target, exits, lines } = setup();
        for (const message of messages) target.emit('warning', new Error(message));
        expect(exits).toEqual([]);
        expect(lines()).toMatchObject(messages.map(message => ({ level: 40, msg: 'Process warning', err: { message } })));
      })
    );
  });

  it('exits the real process with 1 when no exit function is given', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      await fc.assert(
        fc.property(anyWords, message => {
          exit.mockClear();
          const target = new EventEmitter();
          installProcessHandlers({ logger: captureLogs().logger, target });
          target.emit('uncaughtException', new Error(message), 'uncaughtException');
          expect(exit).toHaveBeenCalledWith(1);
        })
      );
    } finally {
      exit.mockRestore();
    }
  });

  it('installs its listeners once per process', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 10 }), times => {
        const { target, logger } = setup();
        for (let i = 0; i < times; i++) installProcessHandlers({ logger, target, exit: () => {} });
        for (const event of ['unhandledRejection', 'uncaughtException', 'warning']) expect(target.listenerCount(event)).toBe(1);
      })
    );
  });
});
