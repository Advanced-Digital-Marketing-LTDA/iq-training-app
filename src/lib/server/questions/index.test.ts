import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CHECK_TYPES, checkQuestion, MAX_LEVEL, MIN_LEVEL, PRACTICE_TYPES, practiceQuestion, type Question } from './index.js';

const level = fc.integer({ min: MIN_LEVEL, max: MAX_LEVEL });
const seed = fc.integer({ min: 0, max: 2 ** 32 - 1 });
const kinds: { type: string; ask: (type: string, level: number, seed: number) => Question }[] = [
  ...PRACTICE_TYPES.map(type => ({ type, ask: practiceQuestion })),
  ...CHECK_TYPES.map(type => ({ type, ask: checkQuestion }))
];

describe.each(kinds)('$type questions', ({ type, ask }) => {
  it('are the same for the same level and seed', async () => {
    await fc.assert(
      fc.property(level, seed, (l, s) => {
        expect(ask(type, l, s)).toEqual(ask(type, l, s));
      })
    );
  });

  it('carry what was asked for, and no two options are the same', async () => {
    await fc.assert(
      fc.property(level, seed, (l, s) => {
        const question = ask(type, l, s);
        expect(question).toMatchObject({ type, level: l, seed: s });
        expect(new Set(question.options.map(option => JSON.stringify(option))).size).toBe(question.options.length);
        expect(question.options[question.answer]).toBeDefined();
      }),
      { numRuns: 300 }
    );
  });

  it('differ from seed to seed and from level to level', () => {
    // The easiest balance puzzles come in only a few forms, so some repeat.
    const texts = new Set<string>();
    for (let l = MIN_LEVEL; l <= MAX_LEVEL; l++) for (let s = 0; s < 20; s++) texts.add(JSON.stringify(ask(type, l, s).prompt));
    expect(texts.size).toBeGreaterThan(170);
  });

  it('put the right answer in every position about equally often', () => {
    const counts = new Map<number, number>();
    let options = 0;
    for (let s = 0; s < 800; s++) {
      const question = ask(type, 5, s);
      options = question.options.length;
      counts.set(question.answer, (counts.get(question.answer) ?? 0) + 1);
    }
    for (let position = 0; position < options; position++) {
      expect(counts.get(position) ?? 0).toBeGreaterThan((800 / options) * 0.6);
      expect(counts.get(position) ?? 0).toBeLessThan((800 / options) * 1.4);
    }
  });

  it.each([MIN_LEVEL - 1, MAX_LEVEL + 1, 1.5, Number.NaN])('refuse level %s', bad => {
    expect(() => ask(type, bad, 1)).toThrow(/level/i);
  });

  it.each([-1, 2 ** 32, 0.5, Number.NaN])('refuse seed %s', bad => {
    expect(() => ask(type, 1, bad)).toThrow(/seed/i);
  });
});

describe('practice and check types', () => {
  it.each(['odd-one-out', 'figure-sequence', 'balance-puzzle', 'missing-operator'])('keeps %s out of practice', type => {
    expect(() => practiceQuestion(type, 1, 1)).toThrow(`"${type}" is not a practice question type`);
    expect(checkQuestion(type, 1, 1).type).toBe(type);
  });

  it.each(['grid-puzzle', 'number-series', 'number-grid'])('keeps %s out of checks', type => {
    expect(() => checkQuestion(type, 1, 1)).toThrow(`"${type}" is not a check question type`);
    expect(practiceQuestion(type, 1, 1).type).toBe(type);
  });

  it.each(['', 'toString', '__proto__', 'cube-net'])('refuses the unknown type "%s" everywhere', type => {
    expect(() => practiceQuestion(type, 1, 1)).toThrow(/not a practice question type/);
    expect(() => checkQuestion(type, 1, 1)).toThrow(/not a check question type/);
  });
});
