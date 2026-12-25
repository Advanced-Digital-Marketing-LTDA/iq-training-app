import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { type Answered, nextWord, spentMs, standings } from './schedule.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = new Date('2026-01-01T08:00:00Z');
const at = (ms: number) => new Date(START.getTime() + ms);
const WORDS = ['a', 'b', 'c', 'd', 'e'];

const answered = (word: string, isRight: boolean, answeredAt: Date): Answered => ({ word, isRight, answeredAt });
/** The time to the next review after these answers, each given when the word was due. */
function gapsAfter(...results: boolean[]): number[] {
  const answers: Answered[] = [];
  let time = START;
  return results.map(isRight => {
    answers.push(answered('a', isRight, time));
    const { dueAt } = standings(answers).get('a')!;
    const gap = dueAt.getTime() - time.getTime();
    time = dueAt;
    return gap;
  });
}
const days = (count: number) => (24 * count - 8) * HOUR;

/** Answers in the order they were given, with the time since the one before. */
const history = fc.array(fc.record({ word: fc.constantFrom(...WORDS.slice(0, 4)), isRight: fc.boolean(), wait: fc.integer({ min: 1, max: 20 * 24 * HOUR }) }), { maxLength: 30 }).map(steps => {
  let time = 0;
  return steps.map(({ word, isRight, wait }) => answered(word, isRight, at((time += wait))));
});

describe('the gap to the next review', () => {
  it('grows with every right answer after a miss, up to the longest one', () => {
    expect(gapsAfter(false, true, true, true, true, true, true, true)).toEqual([5 * MINUTE, days(1), days(3), days(7), days(16), days(35), days(75), days(75)]);
  });

  it('is a week for a word that was known at first sight', () => {
    expect(gapsAfter(true, true, true)).toEqual([days(7), days(16), days(35)]);
  });

  it('starts over with a miss', () => {
    expect(gapsAfter(true, true, false, true, false, false, true)).toEqual([days(7), days(16), 5 * MINUTE, days(1), 5 * MINUTE, 5 * MINUTE, days(1)]);
  });

  it('is shorter after a miss than after a right answer, whatever came before', async () => {
    await fc.assert(
      fc.property(history, fc.constantFrom(...WORDS), (answers, word) => {
        const now = at(1000 * 24 * HOUR);
        const dueAfter = (isRight: boolean) => standings([...answers, answered(word, isRight, now)]).get(word)!.dueAt.getTime();
        expect(dueAfter(false)).toBeLessThan(dueAfter(true));
      })
    );
  });

  it('counts the answers of each word on its own', () => {
    const all = standings([answered('a', true, at(0)), answered('b', false, at(1)), answered('a', true, at(2))]);
    expect(all).toEqual(new Map([['a', { stage: 4, answers: 2, dueAt: at(2 + days(16)) }], ['b', { stage: 0, answers: 1, dueAt: at(1 + 5 * MINUTE) }]]));
  });
});

describe('the next word', () => {
  it('is the one that has been due for longest, then the first new one, and none when all wait', async () => {
    await fc.assert(
      fc.property(history, fc.integer({ min: 0, max: 600 * 24 * HOUR }), (answers, ms) => {
        const now = at(ms);
        const all = standings(answers);
        const next = nextWord(WORDS, all, now);
        const due = [...all].filter(([, { dueAt }]) => dueAt <= now);
        if (due.length > 0) {
          expect(due.map(([word]) => word)).toContain(next);
          for (const [, { dueAt }] of due) expect(all.get(next!)!.dueAt.getTime()).toBeLessThanOrEqual(dueAt.getTime());
        } else {
          expect(next).toBe(WORDS.find(word => !all.has(word)));
        }
        expect(nextWord(WORDS.slice(0, 0), all, at(-1))).toBeNull();
      })
    );
  });

  it('comes back at the moment it is due', () => {
    const all = standings([answered('a', false, at(0))]);
    expect(nextWord(['a'], all, at(5 * MINUTE - 1))).toBeNull();
    expect(nextWord(['a', 'b'], all, at(5 * MINUTE - 1))).toBe('b');
    expect(nextWord(['a', 'b'], all, at(5 * MINUTE))).toBe('a');
  });
});

describe('the time spent on words', () => {
  const card = (from: number, to: number) => ({ answeredAt: at(to), timeTakenMs: to - from });

  it('counts the answers and up to half a minute of reading after each, up to the next word', () => {
    expect(spentMs([], START)).toBe(0);
    expect(spentMs([card(1000, 9000)], START)).toBe(8000);
    expect(spentMs([card(1000, 9000), card(14_000, 20_000)], START)).toBe(19_000);
    expect(spentMs([card(1000, 9000), card(9000 + 10 * MINUTE, 10_000 + 10 * MINUTE)], START)).toBe(39_000);
  });

  it('counts at most five minutes for one word, and nothing twice when two were open at once', () => {
    expect(spentMs([card(0, 20 * MINUTE)], at(-1))).toBe(5 * MINUTE);
    expect(spentMs([card(0, 10_000), card(5000, 12_000)], at(-1))).toBe(17_000);
  });

  it('leaves out what was answered before the session', () => {
    expect(spentMs([card(1000, 9000), card(10_000, 15_000)], at(9000))).toBe(5000);
    expect(spentMs([card(1000, 9000), card(10_000, 15_000)], at(8999))).toBe(14_000);
  });
});
