import * as fc from 'fast-check';
import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createRandom, type Random } from '../questions/random.js';
import { answersOf } from '../testing/answers.js';
import { captureLogs } from '../testing/log-capture.js';
import { compareExercises, type Finisher, type Look, LOOKS } from './comparison.js';

const { logger, lines } = captureLogs();
const compare = (users: readonly Finisher[]) => compareExercises(logger, users);

const DAY = 24 * 3_600_000;
const LEVELS = [1, 2, 3, 4, 5, 6].flatMap(level => [level, level, level]);

interface Gains {
  /** Points that six weeks of n-back add, and six of relational reasoning. */
  nBack?: number;
  relational?: number;
  /** Points that everyone gains in the first three weeks, whatever they do. */
  early?: number;
  /** How many days after it opens a user takes the check of a week. */
  daysLate?: (random: Random) => number;
  /** The share of the checks between the first and the last that a user misses, in percent. */
  missed?: number;
}

const FIRST_START = randomInt(Date.UTC(2000, 0), Date.UTC(2030, 0));

/** Users who take all 13 checks. The first two weeks have n-back for those with an odd place, and then the exercises take turns. */
function program(name: string, places: readonly number[], { nBack = 0, relational = 0, early = 0, daysLate = () => 0, missed = 0 }: Gains): Finisher[] {
  const random = createRandom(name);
  return places.map((place, i) => {
    const start = random.int(20, 50) / 10;
    const startedAt = new Date(FIRST_START + i * DAY);
    /** What was gained by a day of the program, a little each day. */
    const abilityOn = (day: number) =>
      Array.from({ length: day }, (_, past) => {
        const isNBack = (Math.floor(past / 14) + place) % 2 === 1;
        return ((isNBack ? nBack : relational) / 42 + (past < 21 ? early / 21 : 0) + 0.04) / 10;
      }).reduce((sum, gained) => sum + gained, start);
    const checks = Array.from({ length: 13 }, (_, week) => {
      const day = week === 0 ? 0 : week * 7 + daysLate(random);
      return { week, finishedAt: new Date(startedAt.getTime() + day * DAY), answers: answersOf(random, abilityOn(day), LEVELS) };
    }).filter(({ week }) => week === 0 || week === 12 || random.int(1, 100) > missed);
    return { place, startedAt, checks };
  });
}

const upTo = (count: number) => Array.from({ length: count }, (_, i) => i + 1);
const times = <T>(value: T, count: number) => Array.from({ length: count }, () => value);
const anyName = fc.string({ minLength: 1, maxLength: 8 });
const meanOf = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** The first look at each of a few programs of 300 users. One program says too little about chance to judge the method by. */
// A program of hundreds takes seconds, so a failing case is reported as it is and not made smaller.
const programs = (numRuns: number) => ({ numRuns, endOnFailure: true });
const looksAt = (name: string, count: number, gains: Gains) => upTo(count).map(i => compare(program(`${name}:${i}`, upTo(LOOKS[0]), gains)).looks[0]!);

/** What any look says, whoever the users are. */
function expectWhole({ lead, better }: Look): void {
  expect((lead.low + lead.high) / 2).toBeCloseTo(lead.points);
  expect(lead.high).toBeGreaterThanOrEqual(lead.low);
  expect(better).toBe(lead.low > 0 ? 'n-back' : lead.high < 0 ? 'relational' : null);
}

// Hundreds of scores take many times longer while mutations are measured.
describe('the comparison of the exercises', { timeout: 300_000 }, () => {
  it('gives no answer before 300 users', async () => {
    const [user] = program('few', [1], { nBack: 60 });
    await fc.assert(
      fc.property(fc.nat(LOOKS[0] - 1), count => {
        expect(compare(times(user!, count))).toEqual({ finishers: count, looks: [], nextLook: LOOKS[0] });
      })
    );
  });

  it('finds how far one exercise leads the other', async () => {
    await fc.assert(
      fc.property(fc.record({ name: anyName, nBack: fc.integer({ min: 0, max: 12 }), relational: fc.integer({ min: 0, max: 12 }) }), ({ name, nBack, relational }) => {
        const looks = looksAt(name, 5, { nBack, relational });
        looks.forEach(expectWhole);
        const points = meanOf(looks.map(({ lead }) => lead.points));
        // These 13 checks tell the lead of one user to about 36 points, so that of 300 to about 2.1. The range reaches 2.24 times as far, because there are two looks, and not 1.96 times.
        const reach = meanOf(looks.map(({ lead }) => (lead.high - lead.low) / 2));
        expect(Math.abs(points - (nBack - relational))).toBeLessThan(reach);
        expect(reach).toBeGreaterThan(4.15);
        expect(reach).toBeLessThan(5.05);
      }),
      programs(2)
    );
  });

  it('turns around when every user begins with the other exercise', async () => {
    await fc.assert(
      fc.property(fc.record({ name: anyName, nBack: fc.integer({ min: 0, max: 20 }) }), ({ name, nBack }) => {
        const users = program(name, upTo(LOOKS[0]), { nBack });
        const [look, mirrored] = [users, users.map(user => ({ ...user, place: user.place + 1 }))].map(group => compare(group).looks[0]!);
        expect(mirrored!.lead.points).toBeCloseTo(-look!.lead.points);
        expect(mirrored!.lead.low).toBeCloseTo(-look!.lead.high);
        expectWhole(mirrored!);
      }),
      programs(2)
    );
  });

  it('does not take a rise that everyone has early on for the work of an exercise, however many began with it', async () => {
    await fc.assert(
      fc.property(fc.record({ name: anyName, early: fc.integer({ min: 20, max: 30 }), unevenly: fc.constantFrom(1, 2) }), ({ name, early, unevenly }) => {
        const places = upTo(LOOKS[0]).map(i => (i % 3 === 0 ? 3 - unevenly : unevenly));
        const points = upTo(5).map(i => compare(program(`${name}:${i}`, places, { early })).looks[0]!.lead.points);
        expect(Math.abs(meanOf(points))).toBeLessThan(3);
      }),
      programs(1)
    );
  });

  it('looks at the first 300 and the first 1,000 to finish, whatever order they come in', async () => {
    const LATER = 400 * DAY;
    await fc.assert(
      fc.property(fc.record({ name: anyName, nBack: fc.integer({ min: 11, max: 13 }), relational: fc.integer({ min: 14, max: 18 }) }), ({ name, nBack, relational }) => {
        const early = program(`${name}:early`, upTo(LOOKS[0]), { nBack });
        const later = program(`${name}:later`, upTo(LOOKS[1] - LOOKS[0]), { relational }).map(user => ({ ...user, startedAt: new Date(user.startedAt.getTime() + LATER), checks: user.checks.map(check => ({ ...check, finishedAt: new Date(check.finishedAt.getTime() + LATER) })) }));
        // Without answers there is no trend, so counting this user would fail.
        const last = { place: 1, startedAt: new Date(0), checks: [{ week: 0, finishedAt: new Date(Date.UTC(2040, 0, 1)), answers: [] }] };
        const { finishers, looks, nextLook } = compare([last, ...later, ...early]);
        expect(lines().at(-1)).toMatchObject({ level: 20, finishers: LOOKS[1] + 1, msg: 'Exercises compared' });
        expect({ finishers, nextLook }).toEqual({ finishers: LOOKS[1] + 1, nextLook: null });
        expect(looks.map(({ users }) => users)).toEqual([...LOOKS]);
        looks.forEach(expectWhole);
        expect(looks[0]).toEqual(compare(early).looks[0]);
        expect(looks[0]!.better).toBe('n-back');
        expect(looks[1]!.better).toBe('relational');
      }),
      programs(1)
    );
  });

  it('finds the lead of users who take their checks late in their week, or not every week', async () => {
    await fc.assert(
      fc.property(fc.record({ name: anyName, latest: fc.integer({ min: 3, max: 6 }), missed: fc.integer({ min: 0, max: 40 }) }), ({ name, latest, missed }) => {
        const looks = looksAt(name, 5, { nBack: 14, daysLate: random => random.int(3, latest), missed });
        looks.forEach(expectWhole);
        expect(Math.abs(meanOf(looks.map(({ lead }) => lead.points)) - 14)).toBeLessThan(4);
        expect(looks.filter(({ better }) => better === 'n-back').length).toBeGreaterThan(looks.length / 2);
      }),
      programs(2)
    );
  });

  it('leaves out the sealed types, whose difficulty is not known for sure', async () => {
    await fc.assert(
      fc.property(anyName, name => {
        const users = program(name, upTo(LOOKS[0]), {});
        // Every sealed answer is right in the weeks where those who began with n-back had more of it.
        const withSealed = users.map(user => ({ ...user, checks: user.checks.map(check => ({ ...check, answers: [...check.answers, { level: 4, isSealed: true, options: 5, isRight: (check.week % 4 === 2) === (user.place % 2 === 1) }] })) }));
        expect(Math.abs(compare(withSealed).looks[0]!.lead.points - compare(users).looks[0]!.lead.points)).toBeLessThan(0.5);
      }),
      programs(3)
    );
  });

  it('fails loudly when nobody began with one of the exercises, or no check can tell them apart', async () => {
    const users = program('one side', [1, 2], {});
    const ends = users.map(user => ({ ...user, checks: user.checks.filter(({ week }) => week === 0 || week === 12) }));
    await fc.assert(
      fc.property(fc.record({ count: fc.integer({ min: LOOKS[0], max: LOOKS[0] + 100 }), side: fc.constantFrom(0, 1) }), ({ count, side }) => {
        expect(() => compare(times(users[side]!, count))).toThrow(RangeError);
        expect(() => compare([...times(users[side]!, count - 1), users[1 - side]!])).toThrow(RangeError);
        expect(() => compare([...times(ends[0]!, count), ...times(ends[1]!, count)])).toThrow(RangeError);
      }),
      programs(5)
    );
  });
});
