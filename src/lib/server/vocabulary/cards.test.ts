import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRandom } from '../questions/random.js';
import { captureLogs } from '../testing/log-capture.js';
import { directionAfter, drawOptions } from './cards.js';
import { WORDS, wordNamed } from './words.js';

const { logger, lines } = captureLogs();

describe('the words', () => {
  it('are each there once, and never in their own meaning', () => {
    expect(new Set(WORDS.map(({ word }) => word)).size).toBe(WORDS.length);
    for (const { word, meaning } of WORDS) expect(meaning.toLowerCase()).not.toContain(word.slice(0, Math.max(5, word.length - 3)));
  });

  it('are close to each other both ways, and only within a part of speech', () => {
    for (const { word, part, near } of WORDS) {
      for (const other of near) {
        const entry = wordNamed(logger, other);
        expect(entry.part).toBe(part);
        expect(entry.near).toContain(word);
        expect(other).not.toBe(word);
      }
    }
  });

  it('have an example that uses the word, if they have one', () => {
    const examples = WORDS.filter(({ example }) => example !== null);
    expect(examples.length).toBeGreaterThan(100);
    for (const { word, example } of examples) expect(example!.toLowerCase()).toContain(word.replace(/[ey]$/, ''));
  });

  it('fail loudly for one that is not known', () => {
    expect(() => wordNamed(logger, 'other')).toThrow('No word "other" in the vocabulary');
    expect(lines().at(-1)).toMatchObject({ level: 50, word: 'other', msg: 'Word is not in the vocabulary' });
  });
});

describe('the options of a card', () => {
  it('are the word and three others of its kind that mean something else', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...WORDS), fc.string(), (entry, key) => {
        const options = drawOptions(createRandom(key), logger, entry.word);
        expect(options).toHaveLength(4);
        expect(new Set(options).size).toBe(4);
        expect(options).toContain(entry.word);
        for (const option of options) {
          expect(wordNamed(logger, option).part).toBe(entry.part);
          expect(entry.near).not.toContain(option);
        }
        expect(drawOptions(createRandom(key), logger, entry.word)).toEqual(options);
      }),
      { numRuns: 1000 }
    );
  });

  it('put the word in every place, among many others', () => {
    const drawn = Array.from({ length: 200 }, (_, i) => drawOptions(createRandom(`${i}`), logger, WORDS[0]!.word));
    expect(new Set(drawn.map(options => options.indexOf(WORDS[0]!.word)))).toEqual(new Set([0, 1, 2, 3]));
    expect(new Set(drawn.flat()).size).toBeGreaterThan(80);
  });
});

describe('the direction of a card', () => {
  it('starts with the meaning and changes every time', () => {
    expect([0, 1, 2, 3].map(directionAfter)).toEqual(['meaning', 'word', 'meaning', 'word']);
  });
});
