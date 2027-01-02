import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { notWholeFrom } from '../testing/arbitraries.js';
import { captureLogs } from '../testing/log-capture.js';
import { checkQuestion, practiceQuestion } from '../testing/questions.js';
import * as questions from './index.js';
import { CHECK_TYPES, MAX_LEVEL, MIN_LEVEL, PRACTICE_TYPES, type Question } from './index.js';
import { makeQuestion } from './make-question.js';
import { redrawUntil } from './random.js';

const level = fc.integer({ min: MIN_LEVEL, max: MAX_LEVEL });
const seed = fc.integer({ min: 0, max: 2 ** 32 - 1 });
const kinds: { type: string; ask: (type: string, level: number, seed: number) => Question }[] = [
  ...PRACTICE_TYPES.map(type => ({ type, ask: practiceQuestion })),
  ...CHECK_TYPES.map(type => ({ type, ask: checkQuestion }))
];

describe('a stored type, level and seed', () => {
  /** A figure's shape, count, shade, angle and marks. */
  const short = (value: unknown): unknown =>
    typeof value === 'object' && value !== null && 'shape' in value ? Object.values(value) : value;

  // Answers are stored by seed, so a change that draws another question for an old seed would rewrite the user's history.
  it.each([
    {
      type: 'grid-puzzle',
      prompt: [[3, 6, 3, 0, 0], [4, 6, 3, 7, 0], [1, 6, 3, 2, 0], [3, 6, 4, 7, 0], [4, 6, 4, 2, 0], [1, 6, 4, 0, 0], [3, 6, 0, 2, 0], [4, 6, 0, 0, 0]],
      right: [1, 6, 0, 7, 0]
    },
    {
      type: 'number-series',
      prompt: { terms: [37, 6, 47, 4, 57, 6, 67, 12], missing: 2 },
      right: [77, 22]
    },
    {
      type: 'number-grid',
      prompt: { cells: [10, 2, 21, 3, 5, 17, 3, 3] },
      right: 15
    },
    {
      type: 'odd-one-out',
      prompt: [[4, 1, 3, 5, 63], [1, 2, 3, 2, 3], [4, 1, 3, 6, 3], [1, 2, 3, 4, 63], [4, 2, 3, 1, 3]],
      right: [4, 2, 3, 1, 3]
    },
    {
      type: 'figure-sequence',
      prompt: [[3, 1, 0, 5, 0], [3, 1, 1, 2, 0], [3, 1, 3, 5, 0], [3, 1, 0, 6, 0], [3, 1, 1, 5, 0], [3, 1, 3, 2, 0]],
      right: [3, 1, 0, 5, 0]
    },
    {
      type: 'balance-puzzle',
      prompt: { scales: [{ left: [1, 2, 2], right: [0] }, { left: [3, 3, 3, 3], right: [4, 4] }, { left: [4, 2, 4, 2], right: [1] }, { left: [3, 3, 3, 4], right: [2] }], weigh: [0, 0], unit: 3 },
      right: 48
    },
    {
      type: 'missing-operator',
      prompt: { numbers: [17, 12, 3, 9, 3], result: 219 },
      right: ['×', '+', '+', '+']
    },
    {
      type: 'mental-rotation',
      prompt: { cells: [{ x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 1, y: 3 }, { x: 2, y: 3 }] },
      right: { cells: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 3, y: 2 }, { x: 1, y: 3 }], turn: 2 }
    },
    {
      type: 'paper-folding',
      prompt: { size: 6, folds: [{ line: 'y', at: 1.5, over: 'less' }, { line: 'y', at: 3.5, over: 'less' }, { line: 'y', at: 4.5, over: 'more' }], punches: [{ x: 2, y: 4 }, { x: 1, y: 4 }, { x: 3, y: 4 }] },
      right: [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 3, y: 2 }, { x: 1, y: 3 }, { x: 2, y: 3 }, { x: 3, y: 3 }, { x: 1, y: 4 }, { x: 2, y: 4 }, { x: 3, y: 4 }, { x: 1, y: 5 }, { x: 2, y: 5 }, { x: 3, y: 5 }]
    },
    {
      type: 'cube-net',
      prompt: { faces: [{ cell: { x: 1, y: 0 }, symbol: 3, turn: 0 }, { cell: { x: 0, y: 1 }, symbol: 0, turn: 0 }, { cell: { x: 1, y: 1 }, symbol: 4, turn: 0 }, { cell: { x: 2, y: 1 }, symbol: 1, turn: 0 }, { cell: { x: 2, y: 2 }, symbol: 2, turn: 0 }, { cell: { x: 3, y: 2 }, symbol: 5, turn: 0 }], directed: false },
      right: { top: { symbol: 4, turn: 0 }, front: { symbol: 3, turn: 0 }, right: { symbol: 0, turn: 0 } }
    },
    {
      type: 'shape-assembly',
      prompt: { pieces: [[{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 2 }], [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }]] },
      right: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 2, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 1, y: 3 }, { x: 2, y: 3 }, { x: 3, y: 3 }, { x: 2, y: 4 }]
    },
    {
      type: 'syllogism',
      prompt: { statements: [{ form: 'some', subject: 'bakers', object: 'teachers' }, { form: 'no', subject: 'skiers', object: 'bakers' }] },
      right: { form: 'some-not', subject: 'teachers', object: 'skiers' }
    },
    {
      type: 'ordering',
      prompt: { names: ['Noah', 'Kira', 'Mia', 'Gia'], clues: [{ kind: 'beside', name: 'Kira', other: 'Noah' }, { kind: 'between', name: 'Gia', others: ['Kira', 'Mia'] }, { kind: 'beside', name: 'Kira', other: 'Gia' }, { kind: 'before', name: 'Kira', other: 'Mia' }], place: 1 },
      right: 'Noah'
    },
    {
      type: 'analogy',
      prompt: { pair: ['cow', 'calf'], word: 'cat' },
      right: 'kitten'
    },
    {
      type: 'rule-testing',
      prompt: { rule: { form: 'only-if', first: { side: 'letter', traits: [{ trait: 'early', not: false }], join: 'and' }, second: { side: 'number', traits: [{ trait: 'high', not: false }], join: 'and' } }, cards: [22, 'E', 'G', 'U', 'J', 40, 98] },
      right: [0, 1, 2, 4, 5]
    }
  ])('still gives the same $type question', ({ type, prompt, right }) => {
    const question = kinds.find(kind => kind.type === type)!.ask(type, 5, 7);
    expect('figures' in question.prompt ? question.prompt.figures.map(short) : question.prompt).toEqual(prompt);
    expect(short(question.options[question.answer])).toEqual(right);
  });

  // The questions above show what one looks like. These cover 50 seeds at every level.
  it.each([
    ['grid-puzzle', 'f5e5f496a760df4d'],
    ['number-series', '503e809caa083211'],
    ['number-grid', '673b404029bb336a'],
    ['odd-one-out', '5d68526523c50f93'],
    ['figure-sequence', '949f7e8ca76571fa'],
    ['balance-puzzle', '3166d18659ffce53'],
    ['missing-operator', '2457296ecffe1033'],
    ['mental-rotation', 'af2a8df3122ded9a'],
    ['paper-folding', '9471e7153240f241'],
    ['cube-net', '0a82e818a0397cd7'],
    ['shape-assembly', '9a35ce7d68eeb067'],
    ['syllogism', 'd456750f385a559c'],
    ['ordering', '19434701961c6358'],
    ['comparison', 'e2a3ea3023d2de0e'],
    ['deduction', '7436670641e71c49'],
    ['odd-word-out', '326a68eaacd793a3'],
    ['analogy', '934e96be5a226d1a'],
    ['rule-testing', '0da6ef13417eee8d']
  ])('still gives the same %s questions at every level', (type, digest) => {
    const { ask } = kinds.find(kind => kind.type === type)!;
    const hash = createHash('sha256');
    for (let l = MIN_LEVEL; l <= MAX_LEVEL; l++) for (let s = 0; s < 50; s++) hash.update(JSON.stringify(ask(type, l, s)));
    expect(hash.digest('hex').slice(0, 16)).toBe(digest);
  }, 60_000);
});

describe.each(kinds)('$type questions', ({ type, ask }) => {
  it('are the same for the same level and seed', async () => {
    await fc.assert(
      fc.property(level, seed, (l, s) => {
        expect(ask(type, l, s)).toEqual(ask(type, l, s));
      })
    );
  }, 60_000);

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
  }, 60_000);

  it('come in at least 15 forms at every level, and hundreds overall', () => {
    const forms = Array.from({ length: MAX_LEVEL }, (_, i) => new Set(Array.from({ length: 100 }, (_, s) => JSON.stringify(ask(type, MIN_LEVEL + i, s).prompt))));
    for (const form of forms) expect(form.size, `level ${forms.indexOf(form) + MIN_LEVEL}`).toBeGreaterThanOrEqual(15);
    expect(new Set(forms.flatMap(form => [...form])).size).toBeGreaterThan(500);
  }, 60_000);

  it('put the right answer in every position about equally often', () => {
    for (let l = MIN_LEVEL; l <= MAX_LEVEL; l++) {
      // A level can have questions with different numbers of options, so each number is counted by itself.
      const positions = new Map<number, number[]>();
      const drawnIn = (counts: readonly number[]) => counts.reduce((sum, count) => sum + count, 0);
      // With 100 draws for each position, chance alone doesn't take one 40% from the others.
      const isShort = (counts: readonly number[]) => drawnIn(counts) < 100 * counts.length;
      for (let s = 0; s < 800 || (s < 5000 && [...positions.values()].some(isShort)); s++) {
        const { options, answer } = ask(type, l, s);
        const counts = positions.get(options.length) ?? positions.set(options.length, new Array<number>(options.length).fill(0)).get(options.length)!;
        counts[answer]! += 1;
      }
      for (const counts of positions.values()) {
        const drawn = drawnIn(counts);
        expect(isShort(counts), `level ${l}: ${counts.join()}`).toBe(false);
        for (const count of counts) {
          expect(count, `level ${l}: ${counts.join()}`).toBeGreaterThan((drawn / counts.length) * 0.6);
          expect(count, `level ${l}: ${counts.join()}`).toBeLessThan((drawn / counts.length) * 1.4);
        }
      }
    }
  }, 120_000);

  it('refuse any level or seed that is not one', async () => {
    await fc.assert(
      fc.property(level, seed, notWholeFrom(MIN_LEVEL, MAX_LEVEL), notWholeFrom(0, questions.MAX_SEED), (l, s, badLevel, badSeed) => {
        expect(() => ask(type, badLevel, s)).toThrow(/level/i);
        expect(() => ask(type, l, badSeed)).toThrow(/seed/i);
      })
    );
  });
});

describe('practice and check types', () => {
  const askers = [
    { use: 'practice', types: PRACTICE_TYPES as readonly string[], ask: practiceQuestion as (type: string, level: number, seed: number) => Question },
    { use: 'check', types: CHECK_TYPES as readonly string[], ask: checkQuestion as (type: string, level: number, seed: number) => Question }
  ];
  const asked = fc.oneof(fc.constantFrom<string>(...PRACTICE_TYPES, ...CHECK_TYPES), fc.constantFrom('toString', '__proto__', 'constructor'), fc.string());

  it('keep apart: each gives its own types and refuses every other, including the other one’s', async () => {
    expect(PRACTICE_TYPES.filter(type => (CHECK_TYPES as readonly string[]).includes(type))).toEqual([]);
    await fc.assert(
      fc.property(asked, level, seed, (type, l, s) => {
        for (const { use, types, ask } of askers) {
          if (types.includes(type)) expect(ask(type, l, s).type).toBe(type);
          else expect(() => ask(type, l, s)).toThrow(`is not a ${use} question type`);
        }
      }),
      { numRuns: 300 }
    );
  }, 60_000);
});

describe('question logs', () => {
  const practiceType = fc.constantFrom(...PRACTICE_TYPES);

  it('say which question was drawn, and nothing of the question itself', async () => {
    await fc.assert(
      fc.property(practiceType, level, seed, (type, l, s) => {
        const { logger, lines } = captureLogs();
        questions.practiceQuestion(logger, type, l, s);
        expect(lines()).toEqual([expect.objectContaining({ level: 20, type, questionLevel: l, seed: s })]);
        expect(Object.keys(lines()[0]!).sort()).toEqual(['level', 'msg', 'questionLevel', 'seed', 'service', 'time', 'type']);
      })
    );
  });

  it('warn about every refused request, with what was asked and why', async () => {
    const request = fc.oneof(
      fc.tuple(fc.constantFrom<string>(...CHECK_TYPES), level, seed),
      fc.tuple(practiceType, fc.integer({ min: MAX_LEVEL + 1, max: 1000 }), seed),
      fc.tuple(practiceType, level, fc.integer({ min: -1000, max: -1 }))
    );
    await fc.assert(
      fc.property(request, ([type, l, s]) => {
        const { logger, lines } = captureLogs();
        expect(() => questions.practiceQuestion(logger, type, l, s)).toThrow(RangeError);
        expect(lines()).toEqual([expect.objectContaining({ level: 40, type, questionLevel: l, seed: s, err: expect.objectContaining({ message: expect.any(String) }) })]);
      })
    );
  });

  it('record a generator that fails, and pass the error on', async () => {
    await fc.assert(
      fc.property(practiceType, level, seed, fc.string({ minLength: 1 }), (type, l, s, what) => {
        const { logger, lines } = captureLogs();
        const failing = () => makeQuestion(logger, type, l, s, random => redrawUntil<never>(random, what, () => null));
        expect(failing).toThrow(`Could not draw ${what} for ${type}:${l}:${s}`);
        expect(lines()).toEqual([expect.objectContaining({ level: 50, type, questionLevel: l, seed: s, err: expect.objectContaining({ message: expect.stringContaining(what) }) })]);
      }),
      { numRuns: 10 }
    );
  });
});
