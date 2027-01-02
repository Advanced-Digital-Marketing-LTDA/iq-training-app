import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { runCommand } from './cli.js';
import { captureLogs } from './testing/log-capture.js';

const anyName = fc.stringMatching(/^[a-z:-]{1,20}$/);
const anyProblem = fc.stringMatching(/^[a-z][a-z ]{0,40}$/);
const fails = (message: string) => async () => {
  throw new Error(message);
};

/** Runs a command, and gives what it logged and how it wanted to exit. */
async function run(name: string, task: () => Promise<void>) {
  const capture = captureLogs('migrate');
  const exits: number[] = [];
  await runCommand(capture.logger, name, task, code => exits.push(code));
  return { exits, ...capture };
}

describe('runCommand', () => {
  it('logs start and finish and exits 0 when the task succeeds', async () => {
    await fc.assert(
      fc.asyncProperty(anyName, async command => {
        const { exits, lines } = await run(command, async () => {});
        expect(exits).toEqual([0]);
        expect(lines()).toMatchObject([
          { level: 30, command, msg: 'Command started' },
          { level: 30, command, msg: 'Command finished' }
        ]);
      })
    );
  });

  it('logs the failure as fatal with its error and exits 1 when the task fails, without the password of a connection URL', async () => {
    await fc.assert(
      fc.asyncProperty(anyName, anyProblem, fc.stringMatching(/^[A-Za-z0-9]{8,30}$/), async (command, problem, password) => {
        const { exits, lines, raw } = await run(command, fails(`${problem} postgres://owner:SECRET-${password}@db:5432/cs`));
        expect(exits).toEqual([1]);
        expect(lines()).toMatchObject([
          { msg: 'Command started' },
          { level: 60, command, msg: 'Command failed', err: { message: `${problem} postgres://owner:[redacted]@db:5432/cs` } }
        ]);
        expect(raw()).not.toContain(`SECRET-${password}`);
      })
    );
  });

  it('exits the real process when no exit function is given', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    try {
      await fc.assert(
        fc.asyncProperty(anyName, fc.boolean(), async (name, isFailing) => {
          exit.mockClear();
          await runCommand(captureLogs('migrate').logger, name, isFailing ? fails(name) : async () => {});
          expect(exit).toHaveBeenCalledWith(Number(isFailing));
        })
      );
    } finally {
      exit.mockRestore();
    }
  });
});
