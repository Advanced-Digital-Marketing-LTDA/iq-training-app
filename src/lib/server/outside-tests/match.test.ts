import * as fc from 'fast-check';
import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createRandom } from '../questions/random.js';
import { answersOf } from '../testing/answers.js';
import { captureLogs } from '../testing/log-capture.js';
import { type LevelMatch, matchOutsideTests, PEOPLE_NEEDED, type TestedUser } from './match.js';
import type { OutsideResult } from './results.js';

const { logger, lines } = captureLogs();
const match = (users: readonly TestedUser[]) => matchOutsideTests(logger, users);

const LEVELS = [1, 2, 3, 4, 5, 6].flatMap(level => Array.from({ length: 8 }, () => level));
const FIRST_CHECK = randomInt(0, 40_000);
/** The day this many days after the first check, which is finished at midnight. */
const day = (days: number) => new Date(Date.UTC(1970, 0, 1 + FIRST_CHECK + days)).toISOString().slice(0, 10);
const took = (days: number, score: number, test: OutsideResult['test'] = 'wais-5'): OutsideResult => ({ test, takenOn: day(days), score });

/** A user with checks in these weeks, who gains `gain` levels in 12 weeks. */
function user(name: string, ability: number, weeks: readonly number[], gain: number, results: readonly OutsideResult[]): TestedUser {
  const random = createRandom(name);
  return { results, checks: weeks.map(week => ({ week, finishedAt: new Date(day(week * 7)), answers: answersOf(random, ability + (gain * week) / 12, LEVELS) })) };
}

const anyName = fc.string({ minLength: 1, maxLength: 8 });

/** People whose outside score is 80 plus 10 for each level, give or take `off`. */
const starters = (name: string, count: number, off: number, days = 0) =>
  Array.from({ length: count }, (_, i) => {
    const ability = 2 + (i % 5) * 0.75;
    return user(`${name} ${i}`, ability, [0], 0, [took(days, Math.round(80 + 10 * ability + (i % 2 === 0 ? off : -off)))]);
  });

// Hundreds of scores take many times longer while mutations are measured.
describe('the level next to an outside test', { timeout: 60_000 }, () => {
  it('is not matched before there are 100 people', async () => {
    const people = starters('few', PEOPLE_NEEDED - 1, 0);
    await fc.assert(
      fc.property(fc.nat(PEOPLE_NEEDED - 1), count => {
        expect(match(people.slice(0, count))).toEqual({ level: { people: count, finding: null }, gain: { people: 0, finding: null } });
        expect(lines().at(-1)).toMatchObject({ level: 20, users: count, match: { level: { people: count } }, msg: 'Outside tests matched' });
      })
    );
  });

  it('gives a line that foretells the outside scores, and is further off the more they spread', async () => {
    await fc.assert(
      fc.property(anyName, name => {
        const [close, far] = [0, 12].map(off => match(starters(name, 300, off)).level.finding!) as [LevelMatch, LevelMatch];
        // A check can't tell the level exactly, which makes the line flatter than the 1 IQ point for each point that is put in.
        for (const { base, perPoint } of [close, far]) {
          expect(perPoint).toBeGreaterThan(0.6);
          expect(perPoint).toBeLessThan(1);
          expect(base + perPoint * 35).toBeGreaterThan(113);
          expect(base + perPoint * 35).toBeLessThan(117);
        }
        expect(close.correlation).toBeGreaterThan(0.85);
        expect(close.correlation).toBeLessThan(1);
        expect(far.correlation).toBeGreaterThan(0.45);
        expect(far.correlation).toBeLessThan(0.75);
        expect(close.within).toBeLessThan(1.96 * 6);
        // Twelve points to either side of the line add to what the check itself is off by as two separate errors do, in squares.
        const added = Math.sqrt(far.within ** 2 - close.within ** 2) / 1.96;
        expect(added).toBeGreaterThan(10.5);
        expect(added).toBeLessThan(13.5);
      }),
      { numRuns: 5, endOnFailure: true }
    );
  });

  it('moves the line, and nothing else, when every outside score moves', async () => {
    await fc.assert(
      fc.property(anyName, fc.integer({ min: -40, max: 40 }), (name, shift) => {
        const people = starters(name, PEOPLE_NEEDED, 5);
        const before = match(people).level.finding!;
        const after = match(people.map(person => ({ ...person, results: person.results.map(result => ({ ...result, score: result.score + shift })) }))).level.finding!;
        expect(after.base).toBeCloseTo(before.base + shift, 6);
        for (const part of ['perPoint', 'correlation', 'within'] as const) expect(after[part]).toBeCloseTo(before[part], 6);
      }),
      { numRuns: 5 }
    );
  });

  it('counts tests within four weeks of the first check, before it or after it, in whole days', async () => {
    await fc.assert(
      fc.property(fc.oneof(fc.constantFrom(-29, -28, 28, 29), fc.integer({ min: -200, max: 200 })), fc.nat(24 * 3_600_000 - 1), (days, time) => {
        const people = starters('days', 3, 0, days).map(({ checks, results }) => ({ results, checks: checks.map(check => ({ ...check, finishedAt: new Date(check.finishedAt.getTime() + time) })) }));
        expect(match(people).level.people).toBe(Math.abs(days) <= 28 ? 3 : 0);
      })
    );
  });

  it('takes the test closest to the first check, and only that check', async () => {
    const near = starters('near', PEOPLE_NEEDED, 0);
    const expected = match(near).level;
    const farther = fc.record({ days: fc.integer({ min: 1, max: 200 }), isBefore: fc.boolean(), score: fc.integer({ min: 40, max: 160 }) }).map(({ days, isBefore, score }) => took(isBefore ? -days : days, score));
    await fc.assert(
      fc.property(fc.array(farther, { minLength: 1, maxLength: 3 }), fc.integer({ min: 29, max: 300 }), (others, later) => {
        expect(match(near.map(({ checks, results }) => ({ checks, results: [...others, ...results] }))).level).toEqual(expected);
        // Close to a later check only, or with no check at all.
        const notCounted = [user('later', 3, [0, Math.ceil((later + 28) / 7)], 0, [took(Math.ceil((later + 28) / 7) * 7, 120)]), { results: [took(0, 120)], checks: [] }];
        expect(match(notCounted).level.people).toBe(0);
      }),
      { numRuns: 20 }
    );
  });

  it('fails loudly when everyone has the same score or the same level', async () => {
    const [one] = starters('one', 1, 0);
    const people = starters('same', 150, 0);
    await fc.assert(
      fc.property(fc.integer({ min: PEOPLE_NEEDED, max: 150 }), fc.integer({ min: 40, max: 150 }), (count, score) => {
        expect(() => match(Array.from({ length: count }, (_, i) => ({ ...one!, results: [took(0, score + (i % 2))] })))).toThrow(RangeError);
        expect(() => match(people.slice(0, count).map(person => ({ ...person, results: [took(0, score)] })))).toThrow(RangeError);
      }),
      { numRuns: 10 }
    );
  });
});

describe('the gain next to a second outside test', { timeout: 60_000 }, () => {
  const WEEKS = [0, 6, 12];
  /** People who gain `gain` levels in the app, with these outside results. */
  const twice = (count: number, results: (i: number) => OutsideResult[], gain = 1, name = 'twice') => Array.from({ length: count }, (_, i) => user(`${name} ${i}`, 2 + (i % 5) / 2, WEEKS, gain, results(i)));
  const peopleWith = (...results: OutsideResult[]) => match(twice(2, () => results)).gain.people;

  it('is not matched before there are 100 people', async () => {
    const people = twice(PEOPLE_NEEDED - 1, i => [took(0, 100 + (i % 7)), took(84, 110)]);
    await fc.assert(
      fc.property(fc.nat(PEOPLE_NEEDED - 1), count => {
        expect(match(people.slice(0, count)).gain).toEqual({ people: count, finding: null });
      }),
      { numRuns: 20 }
    );
  });

  it('is the average in the app and outside, with a range for the one outside', async () => {
    await fc.assert(
      fc.property(anyName, fc.integer({ min: 5, max: 15 }), fc.integer({ min: -10, max: 30 }), fc.integer({ min: -10, max: 30 }), fc.integer({ min: 200, max: 250 }), (name, tenths, one, other, half) => {
        // A person's gain in the app is an estimate, and with 400 people their average is off by 2 or more in fewer than one case in 100,000.
        const results = (i: number) => [took(0, 90 + (i % 7)), took(84, 90 + (i % 7) + (i % 2 === 0 ? one : other))];
        const { people, finding } = match(twice(2 * half, results, tenths / 10, name)).gain;
        expect(people).toBe(2 * half);
        expect(Math.abs(finding!.appPoints - tenths)).toBeLessThan(2);
        expect(finding!.outside.points).toBeCloseTo((one + other) / 2);
        // Gains half of which are one and half the other have an average that is known to this, and 1.96 times as far holds the true one 95 times out of 100.
        const known = Math.abs(one - other) / (2 * Math.sqrt(2 * half - 1));
        expect(finding!.outside.low).toBeCloseTo((one + other) / 2 - 1.96 * known, 6);
        expect(finding!.outside.high).toBeCloseTo((one + other) / 2 + 1.96 * known, 6);
      }),
      { numRuns: 10, endOnFailure: true }
    );
  });

  it('needs the same test twice, near the first check and near one from week 12 on', async () => {
    const anyTest = fc.constantFrom<OutsideResult['test']>('wais-5', 'wais-iv');
    // The first and last days that count, and the ones next to them.
    const atStart = fc.oneof(fc.constantFrom(-29, -28, 28, 29), fc.integer({ min: -60, max: 40 }));
    const atEnd = fc.oneof(fc.constantFrom(55, 56, 112, 113), fc.integer({ min: 45, max: 150 }));
    await fc.assert(
      fc.property(atStart, atEnd, anyTest, anyTest, (start, end, first, second) => {
        const counts = first === second && Math.abs(start) <= 28 && Math.abs(end - 84) <= 28;
        expect(peopleWith(took(start, 100, first), took(end, 105, second))).toBe(counts ? 2 : 0);
        expect(peopleWith(took(start, 100, first))).toBe(0);
        expect(peopleWith(took(end, 105, second))).toBe(0);
      })
    );
  });

  it('finds the test taken twice also when another one lies closer to the first check', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 0, max: 27 }), fc.integer({ min: 1, max: 28 }), (closer, farther) => {
        fc.pre(closer < farther);
        expect(peopleWith(took(closer, 100, 'wais-iv'), took(farther, 100), took(84, 105))).toBe(2);
      })
    );
  });

  it('never takes one result for both tests', async () => {
    const { checks } = user('slow', 2, WEEKS, 0, []);
    await fc.assert(
      // The first check was finished so long after it was started that one result is close to it and to the last.
      fc.property(fc.integer({ min: 56, max: 83 }), fc.nat(27), (finished, into) => {
        const slow = { checks: [{ ...checks[0]!, finishedAt: new Date(day(finished)) }, ...checks.slice(1)], results: [took(56 + into, 100)] };
        fc.pre(Math.abs(56 + into - finished) <= 28);
        expect(match([slow])).toMatchObject({ level: { people: 1 }, gain: { people: 0 } });
      })
    );
  });

  it('counts the app’s gain up to the check next to the second test', async () => {
    await fc.assert(
      fc.property(anyName, fc.integer({ min: 3, max: 25 }), (name, tenths) => {
        const people = Array.from({ length: PEOPLE_NEEDED }, (_, i) => {
          const { checks } = user(`${name} ${i}`, 2, [0, 6, 12, 18], tenths / 10, []);
          return { checks, results: [took(0, 90 + (i % 7)), took(84, 100)] };
        });
        const upTo12 = people.map(person => ({ ...person, checks: person.checks.slice(0, 3) }));
        expect(match(people).gain).toEqual(match(upTo12).gain);
      }),
      { numRuns: 5 }
    );
  });
});
