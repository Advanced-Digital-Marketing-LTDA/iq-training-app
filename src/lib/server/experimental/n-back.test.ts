import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { notWholeFrom } from '../testing/arbitraries.js';
import { captureLogs } from '../testing/log-capture.js';
import { FIRST_LEVEL, levelAfterRound, loadAt, MAX_LEVEL, nBackRound, type Pressed, scoreRound, type Stream, STREAMS } from './n-back.js';

const { logger, lines } = captureLogs();
const anyLevel = fc.integer({ min: 1, max: MAX_LEVEL });
const anySeed = fc.integer({ min: 0, max: 2 ** 32 - 1 });

/** The trials whose value is the same as `back` trials before, found the slow way. */
const repeats = (values: readonly number[], back: number) => values.flatMap((value, i) => (i >= back && values[i - back] === value ? [i] : []));

describe('the level', () => {
  it('goes back one more trial at every second level, and adds near misses in between', async () => {
    expect(loadAt(1)).toEqual({ back: 1, hasLures: false });
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: MAX_LEVEL - 2 }), level => {
        const [load, harder, harderStill] = [loadAt(level), loadAt(level + 1), loadAt(level + 2)];
        expect(harderStill).toEqual({ back: load.back + 1, hasLures: load.hasLures });
        // One step up adds either near misses or one more trial to go back.
        expect(harder.back - load.back).toBe(load.hasLures ? 1 : 0);
        expect(harder.hasLures).toBe(!load.hasLures);
      })
    );
  });

  it('rises after few mistakes and falls after many, judged by the worse stream, and stays on the ladder', async () => {
    const mistakes = fc.nat(26);
    await fc.assert(
      fc.property(anyLevel, mistakes, mistakes, (level, place, letter) => {
        const next = levelAfterRound(level, { place, letter });
        const most = Math.max(place, letter);
        expect(next).toBe(levelAfterRound(level, { place: letter, letter: place }));
        expect(next).toBe(levelAfterRound(level, { place: most, letter: most }));
        expect(next).toBe(most <= 3 ? Math.min(level + 1, MAX_LEVEL) : most > 5 ? Math.max(level - 1, 1) : level);
      })
    );
    expect(FIRST_LEVEL).toBeGreaterThan(1);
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

  it('uses every place and letter over many rounds', async () => {
    await fc.assert(
      fc.property(anyLevel, anySeed, (level, first) => {
        const trials = Array.from({ length: 30 }, (_, i) => nBackRound(logger, level, first + i).trials).flat();
        for (const stream of STREAMS) expect(new Set(trials.map(trial => trial[stream])).size).toBe(8);
      }),
      { numRuns: 20 }
    );
  });

  it('fails loudly at a level that is not there', async () => {
    await fc.assert(
      fc.property(notWholeFrom(1, MAX_LEVEL), anySeed, (level, seed) => {
        expect(() => nBackRound(logger, level, seed)).toThrow(`No n-back level ${level}`);
        expect(lines().at(-1)).toMatchObject({ level: 50, seed, msg: 'N-back round could not be drawn' });
      })
    );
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
