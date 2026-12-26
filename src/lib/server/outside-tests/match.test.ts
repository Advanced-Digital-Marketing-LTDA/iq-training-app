import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRandom } from '../questions/random.js';
import { answersOf } from '../testing/answers.js';
import { captureLogs } from '../testing/log-capture.js';
import { matchOutsideTests, PEOPLE_NEEDED, type TestedUser } from './match.js';
import type { OutsideResult } from './results.js';

const { logger, lines } = captureLogs();
const match = (users: readonly TestedUser[]) => matchOutsideTests(logger, users);

const LEVELS = [1, 2, 3, 4, 5, 6].flatMap(level => Array.from({ length: 8 }, () => level));
/** The day this many days after the first check, which is finished at midnight. */
const day = (days: number) => new Date(Date.UTC(2027, 0, 1 + days)).toISOString().slice(0, 10);
const took = (days: number, score: number, test: OutsideResult['test'] = 'wais-5'): OutsideResult => ({ test, takenOn: day(days), score });

/** A user with checks in these weeks, who gains `gain` levels in 12 weeks. */
function user(name: string, ability: number, weeks: readonly number[], gain: number, results: readonly OutsideResult[]): TestedUser {
  const random = createRandom(name);
  return { results, checks: weeks.map(week => ({ week, finishedAt: new Date(day(week * 7)), answers: answersOf(random, ability + (gain * week) / 12, LEVELS) })) };
}

/** People whose outside score is 80 plus 10 for each level, give or take `off`. */
const starters = (count: number, off: number, days = 0) =>
  Array.from({ length: count }, (_, i) => {
    const ability = 2 + (i % 5) * 0.75;
    return user(`starter ${i}`, ability, [0], 0, [took(days, Math.round(80 + 10 * ability + (i % 2 === 0 ? off : -off)))]);
  });

// Hundreds of scores take many times longer while mutations are measured.
describe('the level next to an outside test', { timeout: 60_000 }, () => {
  it('is not matched before there are 100 people', () => {
    expect(match([])).toEqual({ level: { people: 0, finding: null }, gain: { people: 0, finding: null } });
    expect(match(starters(PEOPLE_NEEDED - 1, 0)).level).toEqual({ people: 99, finding: null });
    expect(lines().at(-1)).toMatchObject({ level: 20, users: 99, match: { level: { people: 99 } }, msg: 'Outside tests matched' });
  });

  it('gives a line that foretells the outside scores, and how far off it is', () => {
    const [close, far] = [0, 12].map(off => match(starters(300, off)).level.finding!) as [never, never] as { base: number; perPoint: number; correlation: number; within: number }[];
    // A check can't tell the level exactly, which makes the line flatter than the 1 IQ point for each point that is put in.
    for (const { base, perPoint } of [close!, far!]) {
      expect(perPoint).toBeGreaterThan(0.6);
      expect(perPoint).toBeLessThan(1);
      expect(base + perPoint * 35).toBeGreaterThan(113);
      expect(base + perPoint * 35).toBeLessThan(117);
    }
    expect(close!.correlation).toBeGreaterThan(0.85);
    expect(close!.correlation).toBeLessThan(1);
    expect(far!.correlation).toBeGreaterThan(0.45);
    expect(far!.correlation).toBeLessThan(0.75);
    // Twelve points to either side of the line, on top of what the check itself is off by.
    expect(close!.within).toBeLessThan(1.96 * 6);
    expect(far!.within).toBeGreaterThan(1.96 * 12);
    expect(far!.within).toBeLessThan(1.96 * 14);
  });

  it('moves the line, and nothing else, when every outside score moves', async () => {
    const people = starters(100, 5);
    const before = match(people).level.finding!;
    await fc.assert(
      fc.property(fc.integer({ min: -40, max: 40 }), shift => {
        const after = match(people.map(person => ({ ...person, results: person.results.map(result => ({ ...result, score: result.score + shift })) }))).level.finding!;
        expect(after.base).toBeCloseTo(before.base + shift, 6);
        for (const name of ['perPoint', 'correlation', 'within'] as const) expect(after[name]).toBeCloseTo(before[name], 6);
      }),
      { numRuns: 5 }
    );
  });

  it('counts tests within four weeks of the first check, before it or after it', () => {
    const people = (days: number) => match(starters(3, 0, days)).level.people;
    expect([-29, -28, 0, 28, 29].map(people)).toEqual([0, 3, 3, 3, 0]);
  });

  it('counts whole days, whatever the time of the check', () => {
    const inTheAfternoon = (days: number) => starters(1, 0, days).map(({ checks, results }) => ({ results, checks: checks.map(check => ({ ...check, finishedAt: new Date(check.finishedAt.getTime() + 15 * 3_600_000) })) }));
    expect([-29, -28, 28, 29].map(days => match(inTheAfternoon(days)).level.people)).toEqual([0, 1, 1, 0]);
  });

  it('takes the test closest to the first check, and only that check', () => {
    const near = starters(100, 0);
    const others = near.map(({ checks, results }) => ({ checks, results: [took(-9, 60), ...results, took(5, 150)] }));
    expect(match(others).level).toEqual(match(near).level);
    const later = Array.from({ length: 3 }, (_, i) => user(`later ${i}`, 3, [0, 6], 0, [took(42, 120)]));
    expect(match([...later, { results: [took(0, 120)], checks: [] }]).level.people).toBe(0);
  });

  it('fails loudly when everyone has the same score or the same level', () => {
    const [one] = starters(1, 0);
    expect(() => match(Array.from({ length: 100 }, (_, i) => ({ ...one!, results: [took(0, 100 + (i % 2))] })))).toThrow(RangeError);
    expect(() => match(starters(100, 0).map(person => ({ ...person, results: [took(0, 100)] })))).toThrow(RangeError);
  });
});

describe('the gain next to a second outside test', { timeout: 60_000 }, () => {
  const WEEKS = [0, 6, 12];
  /** People who gain a level in the app, and 4 or 8 points outside. */
  const twice = (count: number, results = (i: number) => [took(0, 100), took(84, i % 2 === 0 ? 104 : 108)]) => Array.from({ length: count }, (_, i) => user(`twice ${i}`, 2 + (i % 5) / 2, WEEKS, 1, results(i)));
  const peopleWith = (...results: OutsideResult[]) => match(twice(2, () => results)).gain.people;

  it('is not matched before there are 100 people', () => {
    expect(match(twice(PEOPLE_NEEDED - 1, i => [took(0, 100 + i), took(84, 110)])).gain).toEqual({ people: 99, finding: null });
  });

  it('is the average in the app and outside, with a range for the one outside', () => {
    const { people, finding } = match(twice(100, i => [took(0, 90 + (i % 7)), took(84, 90 + (i % 7) + (i % 2 === 0 ? 4 : 8))])).gain;
    expect(people).toBe(100);
    expect(finding!.appPoints).toBeGreaterThan(8.5);
    expect(finding!.appPoints).toBeLessThan(11.5);
    // The gains outside have a standard deviation of 2.01, so their average is known to 0.201.
    expect(finding!.outside.points).toBeCloseTo(6);
    expect(finding!.outside.low).toBeCloseTo(6 - 1.96 * 0.201, 3);
    expect(finding!.outside.high).toBeCloseTo(6 + 1.96 * 0.201, 3);
  });

  it('needs the same test twice, near the first check and near one from week 12 on', () => {
    expect(peopleWith(took(0, 100), took(84, 105))).toBe(2);
    expect(peopleWith(took(0, 100), took(84 + 28, 105))).toBe(2);
    expect(peopleWith(took(0, 100), took(84 - 28, 105))).toBe(2);
    expect(peopleWith(took(0, 100), took(84 + 29, 105))).toBe(0);
    expect(peopleWith(took(0, 100), took(84 - 29, 105))).toBe(0);
    expect(peopleWith(took(0, 100), took(84, 105, 'wais-iv'))).toBe(0);
    expect(peopleWith(took(84, 105))).toBe(0);
    expect(peopleWith(took(0, 100))).toBe(0);
  });

  it('finds the test taken twice also when another one lies closer to the first check', () => {
    expect(peopleWith(took(0, 100, 'wais-iv'), took(5, 100), took(84, 105))).toBe(2);
  });

  it('never takes one result for both tests', () => {
    const { checks } = user('slow', 2, WEEKS, 0, []);
    // The first check was finished 60 days after it was started.
    const slow = { checks: [{ ...checks[0]!, finishedAt: new Date(day(60)) }, ...checks.slice(1)], results: [took(70, 100)] };
    expect(match([slow])).toMatchObject({ level: { people: 1 }, gain: { people: 0 } });
  });

  it('counts the app’s gain up to the check next to the second test', () => {
    const people = Array.from({ length: 100 }, (_, i) => {
      const { checks } = user(`longer ${i}`, 2, [0, 6, 12, 18], 1.5, []);
      return { checks, results: [took(0, 90 + (i % 7)), took(84, 100)] };
    });
    const upTo12 = people.map(person => ({ ...person, checks: person.checks.slice(0, 3) }));
    expect(match(people).gain).toEqual(match(upTo12).gain);
  });
});
