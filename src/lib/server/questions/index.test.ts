import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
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
  }, 60_000);

  it.each([MIN_LEVEL - 1, MAX_LEVEL + 1, 1.5, Number.NaN])('refuse level %s', bad => {
    expect(() => ask(type, bad, 1)).toThrow(/level/i);
  });

  it.each([-1, 2 ** 32, 0.5, Number.NaN])('refuse seed %s', bad => {
    expect(() => ask(type, 1, bad)).toThrow(/seed/i);
  });
});

describe('practice and check types', () => {
  it.each(['odd-one-out', 'figure-sequence', 'balance-puzzle', 'missing-operator', 'cube-net', 'shape-assembly', 'analogy', 'rule-testing'])('keeps %s out of practice', type => {
    expect(() => practiceQuestion(type, 1, 1)).toThrow(`"${type}" is not a practice question type`);
    expect(checkQuestion(type, 1, 1).type).toBe(type);
  });

  it.each(['grid-puzzle', 'number-series', 'number-grid', 'mental-rotation', 'paper-folding', 'syllogism', 'ordering', 'comparison', 'deduction', 'odd-word-out'])('keeps %s out of checks', type => {
    expect(() => checkQuestion(type, 1, 1)).toThrow(`"${type}" is not a check question type`);
    expect(practiceQuestion(type, 1, 1).type).toBe(type);
  });

  it.each(['', 'toString', '__proto__', 'sudoku'])('refuses the unknown type "%s" everywhere', type => {
    expect(() => practiceQuestion(type, 1, 1)).toThrow(/not a practice question type/);
    expect(() => checkQuestion(type, 1, 1)).toThrow(/not a check question type/);
  });
});

describe('question logs', () => {
  it('say which question was drawn, but not its answer', () => {
    const { logger, lines } = captureLogs();
    questions.practiceQuestion(logger, 'number-grid', 4, 17);
    expect(lines()).toEqual([expect.objectContaining({ level: 20, msg: 'Question drawn', type: 'number-grid', questionLevel: 4, seed: 17 })]);
    expect(Object.keys(lines()[0]!).sort()).toEqual(['level', 'msg', 'questionLevel', 'seed', 'service', 'time', 'type']);
  });

  it.each([
    ['cube-net', 4, 17],
    ['number-grid', 11, 17],
    ['number-grid', 4, -1]
  ])('warn about a refused request for %s at level %s with seed %s', (type, level, seed) => {
    const { logger, lines } = captureLogs();
    expect(() => questions.practiceQuestion(logger, type, level, seed)).toThrow(RangeError);
    expect(lines()).toEqual([expect.objectContaining({ level: 40, type, questionLevel: level, seed, err: expect.objectContaining({ message: expect.stringMatching(/not a/) }) })]);
  });

  it('record a generator that fails, and pass the error on', () => {
    const { logger, lines } = captureLogs();
    const failing = () => makeQuestion(logger, 'number-grid', 4, 17, random => redrawUntil<never>(random, 'a grid', () => null));
    expect(failing).toThrow(/a grid for number-grid:4:17/);
    expect(lines()).toEqual([expect.objectContaining({ level: 50, type: 'number-grid', questionLevel: 4, seed: 17, err: expect.objectContaining({ message: expect.stringContaining('a grid') }) })]);
  });
});
