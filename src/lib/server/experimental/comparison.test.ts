import { describe, expect, it } from 'vitest';
import { createRandom } from '../questions/random.js';
import { answersOf } from '../testing/answers.js';
import { captureLogs } from '../testing/log-capture.js';
import { compareExercises, type Finisher, LOOKS } from './comparison.js';

const { logger, lines } = captureLogs();
const compare = (users: readonly Finisher[]) => compareExercises(logger, users);

const LEVELS = [1, 2, 3, 4, 5, 6].flatMap(level => [level, level, level]);

interface Gains {
  /** Points that six weeks of n-back add, and six of relational reasoning. */
  nBack?: number;
  relational?: number;
  /** Points that everyone gains in the first three weeks, whatever they do. */
  early?: number;
}

/** Users who take all 13 checks. The first two weeks have n-back for those with an odd place, and then the exercises take turns. */
function program(name: string, places: readonly number[], { nBack = 0, relational = 0, early = 0 }: Gains): Finisher[] {
  const random = createRandom(name);
  return places.map((place, i) => {
    let ability = random.int(20, 50) / 10;
    const checks = Array.from({ length: 13 }, (_, week) => {
      if (week > 0) {
        const isNBack = (Math.floor((week - 1) / 2) + place) % 2 === 1;
        ability += ((isNBack ? nBack : relational) / 6 + (week <= 3 ? early / 3 : 0) + 0.3) / 10;
      }
      return { week, answers: answersOf(random, ability, LEVELS) };
    });
    return { place, finishedAt: new Date(Date.UTC(2027, 0, 1 + i)), checks };
  });
}

const upTo = (count: number) => Array.from({ length: count }, (_, i) => i + 1);

describe('the comparison of the exercises', () => {
  it('gives no answer before 300 users', () => {
    const users = program('few', upTo(2), { nBack: 60 });
    expect(compare([])).toEqual({ finishers: 0, looks: [], nextLook: 300 });
    expect(compare(Array.from({ length: 299 }, () => users[0]!))).toEqual({ finishers: 299, looks: [], nextLook: 300 });
  });

  it.each([
    [{ nBack: 10 }, 10, 'n-back'],
    [{ relational: 10 }, -10, 'relational'],
    [{ nBack: 6, relational: 6 }, 0, null]
  ] as const)('finds what %o adds up to', (gains, lead, better) => {
    const { finishers, looks, nextLook } = compare(program('strong', upTo(300), gains));
    expect({ finishers, nextLook, count: looks.length }).toEqual({ finishers: 300, nextLook: 1000, count: 1 });
    const [look] = looks;
    expect(look).toMatchObject({ users: 300, better });
    expect(look!.lead.low).toBeLessThan(lead);
    expect(look!.lead.high).toBeGreaterThan(lead);
    // These 13 checks tell the lead of one user to about 32 points, so that of 300 to about 1.9, and the range reaches 2.24 times as far.
    const reach = (look!.lead.high - look!.lead.low) / 2;
    expect(reach).toBeGreaterThan(3.5);
    expect(reach).toBeLessThan(5.2);
    expect((look!.lead.high + look!.lead.low) / 2).toBeCloseTo(look!.lead.points);
  });

  it('does not take a rise that everyone has early on for the work of an exercise, however many began with it', () => {
    const [look] = compare(program('early', upTo(300).map(i => (i % 3 === 0 ? 2 : 1)), { early: 25 })).looks;
    expect(look!.better).toBeNull();
    expect(Math.abs(look!.lead.points)).toBeLessThan(3);
  });

  it('looks at the first 300 and the first 1,000 to finish, whatever order they come in', { timeout: 30_000 }, () => {
    const early = program('first', upTo(300), { nBack: 10 });
    const later = program('later', upTo(700), { relational: 12 }).map(user => ({ ...user, finishedAt: new Date(user.finishedAt.getTime() + 400 * 24 * 3_600_000) }));
    // Without checks there is no trend, so counting this user would fail.
    const last = { place: 1, finishedAt: new Date(Date.UTC(2040, 0, 1)), checks: [] };
    const { finishers, looks, nextLook } = compare([last, ...later, ...early]);
    expect({ finishers, nextLook }).toEqual({ finishers: 1001, nextLook: null });
    expect(looks.map(({ users, better }) => ({ users, better }))).toEqual([{ users: LOOKS[0], better: 'n-back' }, { users: LOOKS[1], better: 'relational' }]);
    expect(lines().at(-1)).toMatchObject({ level: 20, finishers: 1001, msg: 'Exercises compared' });
    expect(looks[0]).toEqual(compare(early).looks[0]);
  });

  it('leaves out the sealed types, whose difficulty is not known for sure', () => {
    const users = program('sealed', upTo(300), {});
    // Every sealed answer is right in the weeks where those who began with n-back had more of it.
    const withSealed = users.map(user => ({ ...user, checks: user.checks.map(check => ({ ...check, answers: [...check.answers, { level: 4, isSealed: true, options: 5, isRight: (check.week % 4 === 2) === (user.place % 2 === 1) }] })) }));
    expect(Math.abs(compare(withSealed).looks[0]!.lead.points - compare(users).looks[0]!.lead.points)).toBeLessThan(0.5);
  });

  it('fails loudly when nobody began with one of the exercises, or no check can tell them apart', () => {
    const users = program('one side', [1, 2], {});
    const many = (user: Finisher, count: number) => Array.from({ length: count }, () => user);
    expect(() => compare(many(users[0]!, 300))).toThrow(RangeError);
    expect(() => compare([...many(users[0]!, 299), users[1]!])).toThrow(RangeError);
    const ends = users.map(user => ({ ...user, checks: user.checks.filter(({ week }) => week === 0 || week === 12) }));
    expect(() => compare([...many(ends[0]!, 150), ...many(ends[1]!, 150)])).toThrow(RangeError);
  });
});
