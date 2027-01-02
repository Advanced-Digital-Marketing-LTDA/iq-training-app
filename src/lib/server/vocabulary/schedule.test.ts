import * as fc from 'fast-check';
import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { type Answered, nextWord, spentMs, standings } from './schedule.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = new Date(randomInt(Date.UTC(2000, 0), Date.UTC(2100, 0)));
const at = (ms: number) => new Date(START.getTime() + ms);
const WORDS = ['a', 'b', 'c', 'd', 'e'];

const answered = (word: string, isRight: boolean, answeredAt: Date): Answered => ({ word, isRight, answeredAt });
/** The time to the next review after each of these answers, each given when the word was due. */
function gapsAfter(results: readonly boolean[]): number[] {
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
/** A review is due eight hours before the full days are over. */
const days = (count: number) => (24 * count - 8) * HOUR;
const LADDER = [1, 3, 7, 16, 35, 75].map(days);

/** Answers in the order they were given, with the time since the one before. */
const history = fc.array(fc.record({ word: fc.constantFrom(...WORDS.slice(0, 4)), isRight: fc.boolean(), wait: fc.integer({ min: 1, max: 20 * 24 * HOUR }) }), { maxLength: 30 }).map(steps => {
  let time = 0;
  return steps.map(({ word, isRight, wait }) => answered(word, isRight, at((time += wait))));
});

describe('the gap to the next review', () => {
  it('is five minutes after a miss, and climbs one step with each right answer, up to the longest', async () => {
    await fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 20 }), results => {
        const gaps = gapsAfter(results);
        for (const [i, isRight] of results.entries()) {
          if (!isRight) expect(gaps[i]).toBe(5 * MINUTE);
          // A word that is known at first sight begins at a week.
          else if (i === 0) expect(gaps[i]).toBe(days(7));
          else expect(gaps[i]).toBe(results[i - 1] ? LADDER[Math.min(LADDER.indexOf(gaps[i - 1]!) + 1, LADDER.length - 1)] : LADDER[0]);
        }
      })
    );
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

  it('counts the answers of each word on its own', async () => {
    await fc.assert(
      fc.property(history, answers => {
        const all = standings(answers);
        expect(new Set(all.keys())).toEqual(new Set(answers.map(({ word }) => word)));
        for (const [word, standing] of all) {
          const own = answers.filter(answer => answer.word === word);
          expect(standing).toEqual(standings(own).get(word));
          expect(standing.answers).toBe(own.length);
        }
      })
    );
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
        expect(nextWord([], all, at(-1))).toBeNull();
      })
    );
  });

  it('comes back at the moment it is due', async () => {
    await fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 10 }), results => {
        const all = standings(results.map((isRight, i) => answered('a', isRight, at(i))));
        const due = all.get('a')!.dueAt.getTime();
        expect(nextWord(['a'], all, new Date(due - 1))).toBeNull();
        expect(nextWord(['a', 'b'], all, new Date(due - 1))).toBe('b');
        expect(nextWord(['a', 'b'], all, new Date(due))).toBe('a');
      })
    );
  });
});

describe('the time spent on words', () => {
  /** Cards one after the other: how long each took to answer, and the pause before it was shown. */
  const anyCards = fc.array(fc.record({ taken: fc.integer({ min: 0, max: 20 * MINUTE }), pause: fc.integer({ min: 0, max: HOUR }) }), { maxLength: 15 });
  const inTurn = (cards: readonly { taken: number; pause: number }[]) => {
    let time = 0;
    return cards.map(({ taken, pause }) => ({ answeredAt: at((time += pause + taken)), timeTakenMs: taken }));
  };
  const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
  /** At most five minutes count for one word. */
  const answering = (cards: readonly { taken: number }[]) => sum(cards.map(({ taken }) => Math.min(taken, 5 * MINUTE)));

  it('counts the answers, and up to half a minute of reading after each, up to the next word', async () => {
    await fc.assert(
      fc.property(anyCards, cards => {
        expect(spentMs(inTurn(cards), at(-1))).toBe(answering(cards) + sum(cards.slice(1).map(({ pause }) => Math.min(pause, MINUTE / 2))));
      })
    );
  });

  it('counts nothing twice when two words were open at once', async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: MINUTE }), { minLength: 2, maxLength: 10 }), taken => {
        // Each was shown before the one before it was answered.
        const cards = taken.map((ms, i) => ({ answeredAt: at(i), timeTakenMs: ms + 1 }));
        expect(spentMs(cards, at(-1))).toBe(sum(cards.map(({ timeTakenMs }) => timeTakenMs)));
      })
    );
  });

  it('leaves out what was answered before the session', async () => {
    await fc.assert(
      fc.property(anyCards, fc.nat(), (cards, pick) => {
        const answers = inTurn(cards);
        const since = at(pick % (1 + (answers.at(-1)?.answeredAt.getTime() ?? 0) - START.getTime()));
        expect(spentMs(answers, since)).toBe(spentMs(answers.filter(({ answeredAt }) => answeredAt > since), at(-1)));
      })
    );
  });
});
