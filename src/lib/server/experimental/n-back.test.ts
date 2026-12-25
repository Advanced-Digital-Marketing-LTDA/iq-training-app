import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { captureLogs } from '../testing/log-capture.js';
import { FIRST_LEVEL, levelAfterRound, loadAt, MAX_LEVEL, nBackRound, type Pressed, scoreRound, type Stream, STREAMS } from './n-back.js';

const { logger, lines } = captureLogs();
const anyLevel = fc.integer({ min: 1, max: MAX_LEVEL });
const anySeed = fc.integer({ min: 0, max: 2 ** 32 - 1 });

/** The trials whose value is the same as `back` trials before, found the slow way. */
const repeats = (values: readonly number[], back: number) => values.flatMap((value, i) => (i >= back && values[i - back] === value ? [i] : []));

describe('the level', () => {
  it('goes back one more trial at every second level, and adds near misses in between', () => {
    expect([1, 2, 3, 4, 5, MAX_LEVEL].map(loadAt)).toEqual([{ back: 1, hasLures: false }, { back: 2, hasLures: false }, { back: 2, hasLures: true }, { back: 3, hasLures: false }, { back: 3, hasLures: true }, { back: 9, hasLures: true }]);
  });

  it('rises after at most three mistakes in each stream, and falls after more than five in one', () => {
    const after = (place: number, letter: number, level = 5) => levelAfterRound(level, { place, letter });
    expect([after(0, 0), after(3, 3), after(4, 0), after(0, 4), after(5, 5), after(6, 0), after(0, 6)]).toEqual([6, 6, 5, 5, 5, 4, 4]);
    expect([after(0, 0, MAX_LEVEL), after(9, 9, 1)]).toEqual([MAX_LEVEL, 1]);
    expect(FIRST_LEVEL).toBe(2);
  });
});

describe('a round', () => {
  it('has six matches in each stream, two of them in both, and as many trials as it takes', async () => {
    await fc.assert(
      fc.property(anyLevel, anySeed, (level, seed) => {
        const round = nBackRound(logger, level, seed);
        const { back } = loadAt(level);
        const matches = STREAMS.map(stream => repeats(round.trials.map(trial => trial[stream]), back));
        expect(round.trials).toHaveLength(20 + back);
        expect(matches.map(({ length }) => length)).toEqual([6, 6]);
        expect(matches[0]!.filter(i => matches[1]!.includes(i))).toHaveLength(2);
        expect({ place: matches[0], letter: matches[1] }).toEqual(round.matches);
        for (const { place, letter } of round.trials) for (const value of [place, letter]) expect(value >= 0 && value < 8 && Number.isInteger(value)).toBe(true);
        expect(nBackRound(logger, level, seed)).toEqual(round);
      })
    );
  });

  it('has near misses, one trial too early or too late, only at the levels for them', async () => {
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: MAX_LEVEL }), anySeed, (level, seed) => {
        const { trials, matches } = nBackRound(logger, level, seed);
        const { back, hasLures } = loadAt(level);
        for (const stream of STREAMS) {
          const values = trials.map(trial => trial[stream]);
          const near = new Set([back - 1, back + 1].flatMap(other => repeats(values, other)).filter(i => i >= back && !matches[stream].includes(i)));
          if (hasLures) expect(near.size).toBeGreaterThanOrEqual(4);
          else expect(near.size).toBe(0);
        }
      })
    );
  });

  it('uses every place and letter over many rounds', () => {
    const trials = Array.from({ length: 30 }, (_, seed) => nBackRound(logger, 3, seed).trials).flat();
    for (const stream of STREAMS) expect(new Set(trials.map(trial => trial[stream])).size).toBe(8);
  });

  it.each([0, 1.5, MAX_LEVEL + 1])('fails loudly at a level that is not there: %d', level => {
    expect(() => nBackRound(logger, level, 1)).toThrow(`No n-back level ${level}`);
    expect(lines().at(-1)).toMatchObject({ level: 50, questionLevel: level, seed: 1, msg: 'N-back round could not be drawn' });
  });
});

describe('the score of a round', () => {
  it('counts every match that was missed and every press without a match, in each stream', async () => {
    await fc.assert(
      fc.property(anyLevel, anySeed, fc.record({ place: fc.uniqueArray(fc.nat(19)), letter: fc.uniqueArray(fc.nat(19)) }), (level, seed, pressed: Pressed) => {
        const { matches } = nBackRound(logger, level, seed);
        const wrong = (stream: Stream) => Array.from({ length: 30 }, (_, i) => i).filter(i => matches[stream].includes(i) !== pressed[stream].includes(i)).length;
        expect(scoreRound(matches, pressed)).toEqual({ place: wrong('place'), letter: wrong('letter') });
        expect(scoreRound(matches, matches)).toEqual({ place: 0, letter: 0 });
      })
    );
  });
});
