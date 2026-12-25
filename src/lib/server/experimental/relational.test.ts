import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { captureLogs } from '../testing/log-capture.js';
import { MAX_RELATIONAL_LEVEL, type Premise, type RelationalAnswer, relationalQuestion } from './relational.js';

const { logger, lines } = captureLogs();
const anyLevel = fc.integer({ min: 1, max: MAX_RELATIONAL_LEVEL });
const anySeed = fc.integer({ min: 0, max: 2 ** 32 - 1 });

/** Every way to give each word one of these values. */
function* assignments(words: readonly string[], values: readonly number[]): Generator<Map<string, number>> {
  const [word, ...rest] = words;
  if (word === undefined) yield new Map();
  else for (const value of values) for (const others of assignments(rest, values)) yield others.set(word, value);
}

const holds = ({ left, relation, right }: Premise, values: Map<string, number>): boolean => {
  const [a, b] = [values.get(left)!, values.get(right)!];
  return { same: a === b, opposite: a === -b, more: a > b, less: a < b }[relation];
};

/** The one relation that fits all premises in every possible world, or `unknown`. */
function solve(premises: readonly Premise[], [left, right]: readonly [string, string]): RelationalAnswer {
  const words = [...new Set(premises.flatMap(premise => [premise.left, premise.right]))];
  const isOrder = premises.some(({ relation }) => relation === 'more' || relation === 'less');
  const possible = new Set<RelationalAnswer>();
  for (const world of assignments(words, isOrder ? words.map((_, i) => i) : [-1, 1])) {
    if (!premises.every(premise => holds(premise, world))) continue;
    for (const relation of isOrder ? (['more', 'less'] as const) : (['same', 'opposite'] as const)) if (holds({ left, relation, right }, world)) possible.add(relation);
  }
  expect(possible.size).toBeGreaterThan(0);
  return possible.size === 1 ? [...possible][0]! : 'unknown';
}

describe('a relational question', () => {
  it('has the answer that follows from its premises, and no other', { timeout: 60_000 }, async () => {
    await fc.assert(
      // Six premises with seven words take the slow way too long.
      fc.property(fc.integer({ min: 1, max: 8 }), anySeed, (level, seed) => {
        const { premises, asked, options, answer } = relationalQuestion(logger, level, seed);
        expect(options[answer]).toBe(solve(premises, asked));
      }),
      { numRuns: 300 }
    );
  });

  it('has more premises at higher levels, and always needs both words that it asks about', async () => {
    await fc.assert(
      fc.property(anyLevel, anySeed, (level, seed) => {
        const question = relationalQuestion(logger, level, seed);
        const { premises, asked, options } = question;
        expect(premises).toHaveLength(2 + Math.floor((level - 1) / 2));
        for (const word of asked) expect(premises.filter(({ left, right }) => left === word || right === word)).toHaveLength(1);
        expect(premises.some(({ left, right }) => asked.includes(left) && asked.includes(right))).toBe(false);
        expect(options).toHaveLength(3);
        const uses = new Map<string, number>();
        for (const { left, right } of premises) for (const word of [left, right]) uses.set(word, (uses.get(word) ?? 0) + 1);
        expect(Math.max(...uses.values())).toBeLessThanOrEqual(2);
        for (const word of uses.keys()) expect(word).toMatch(/^[A-Z][AEIOU][A-Z]$/);
        // Only opposites come in two groups of words when nothing follows. Steps of more and less always join up.
        const groups = options.includes('same') && options[question.answer] === 'unknown' ? 2 : 1;
        expect(uses.size).toBe(premises.length + groups);
        expect(relationalQuestion(logger, level, seed)).toEqual(question);
      })
    );
  });

  it('gives its premises in the order of the chain only at the odd levels', () => {
    const isInOrder = (level: number, seed: number) => {
      const { premises } = relationalQuestion(logger, level, seed);
      return premises.slice(1).every(({ left, right }, i) => [left, right].some(word => word === premises[i]!.left || word === premises[i]!.right));
    };
    const share = (level: number) => Array.from({ length: 200 }, (_, seed) => isInOrder(level, seed)).filter(Boolean).length / 200;
    expect(share(8)).toBeLessThan(0.3);
    expect(share(7)).toBeGreaterThan(share(8) + 0.4);
  });

  it.each(['same', 'more'] as const)('has each of the three answers about as often as the others: %s', kind => {
    const answers = Array.from({ length: 3000 }, (_, seed) => relationalQuestion(logger, 5, seed))
      .filter(({ options }) => options.includes(kind))
      .map(({ options, answer }) => options[answer]!);
    expect(answers.length).toBeGreaterThan(1200);
    for (const option of new Set(answers)) expect(answers.filter(answer => answer === option).length / answers.length).toBeCloseTo(1 / 3, 1);
    expect(new Set(answers).size).toBe(3);
  });

  it('says each relation from both sides, so that no word in it gives the answer away', () => {
    const questions = Array.from({ length: 2000 }, (_, seed) => relationalQuestion(logger, 5, seed)).filter(({ options, answer }) => options[answer] === 'more');
    const more = questions.flatMap(({ premises }) => premises).filter(({ relation }) => relation === 'more').length;
    expect(more / questions.flatMap(({ premises }) => premises).length).toBeCloseTo(0.5, 1);
  });

  it.each([0, 1.5, MAX_RELATIONAL_LEVEL + 1])('fails loudly at a level that is not there: %d', level => {
    expect(() => relationalQuestion(logger, level, 1)).toThrow(`No relational level ${level}`);
    expect(lines().at(-1)).toMatchObject({ level: 50, questionLevel: level, seed: 1, msg: 'Relational question could not be drawn' });
  });
});
