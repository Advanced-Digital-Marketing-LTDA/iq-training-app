import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import type { Comparison, Look } from './experimental/comparison.js';
import type { Match, Shown } from './outside-tests/match.js';
import { sayReport } from './report.js';

const value = fc.double({ min: -200, max: 200, noNaN: true });
const points = fc.record({ points: value, low: value, high: value });
const count = fc.nat(100_000);
const look: fc.Arbitrary<Look> = fc.record({ users: count, lead: points, better: fc.constantFrom('n-back' as const, 'relational' as const, null) });
const comparison: fc.Arbitrary<Comparison> = fc.record({ finishers: count, looks: fc.array(look, { maxLength: 2 }), nextLook: fc.option(count) });
const shown = <Finding>(finding: fc.Arbitrary<Finding>): fc.Arbitrary<Shown<Finding>> => fc.record({ people: count, finding: fc.option(finding) });
const match: fc.Arbitrary<Match> = fc.record({
  level: shown(fc.record({ base: value, perPoint: value, correlation: fc.double({ min: -1, max: 1, noNaN: true }), within: value })),
  gain: shown(fc.record({ appPoints: value, outside: points }))
});

/** The numbers with a decimal point in a line, in order. */
const decimals = (line: string) => (line.match(/-?\d+\.\d+/g) ?? []).map(Number);
const whole = (line: string) => (line.match(/(?<![.\d])\d+(?!\.?\d)/g) ?? []).map(Number);
function expectNear(said: number[], exact: number[], places: number[]) {
  expect(said).toHaveLength(exact.length);
  said.forEach((each, i) => expect(Math.abs(each - exact[i]!)).toBeLessThanOrEqual(0.5 / 10 ** places[i]! + 1e-9));
}

it('gives every number that the users show together, each result with its range, and how many people are missing', async () => {
  await fc.assert(
    fc.property(comparison, match, (compared, matched) => {
      const text = sayReport(compared, matched);
      const lines = text.split('\n');
      expect(text).not.toMatch(/-0\.0+(?!\d)/);
      expect(lines).toHaveLength(compared.looks.length + 6);
      expect(whole(lines[1]!)[0]).toBe(compared.finishers);
      expect(lines[1]!.includes('next comparison')).toBe(compared.nextLook !== null);
      if (compared.nextLook !== null) expect(whole(lines[1]!).at(-1)).toBe(compared.nextLook);

      compared.looks.forEach(({ users, lead, better }, i) => {
        const line = lines[2 + i]!;
        expect(line.startsWith(`First ${users} users: `)).toBe(true);
        expect(/No clear difference/.test(line)).toBe(better === null);
        expect(/N-back adds more/.test(line)).toBe(better === 'n-back');
        expect(/Relational reasoning adds more/.test(line)).toBe(better === 'relational');
        expectNear(decimals(line), [lead.points, lead.low, lead.high], [1, 1, 1]);
      });

      const [level, gain] = lines.slice(-2) as [string, string];
      for (const [line, { people, finding }] of [[level, matched.level], [gain, matched.gain]] as const) {
        expect(whole(line)).toContain(people);
        expect(/of the \d+ people needed/.test(line)).toBe(finding === null);
      }
      if (matched.level.finding) {
        const { base, perPoint, correlation, within } = matched.level.finding;
        expectNear(decimals(level), [base, perPoint, correlation, within], [1, 2, 2, 1]);
      }
      if (matched.gain.finding) {
        const { appPoints, outside } = matched.gain.finding;
        expectNear(decimals(gain), [appPoints, outside.points, outside.low, outside.high], [1, 1, 1, 1]);
      }
    })
  );
});
