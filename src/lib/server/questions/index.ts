import { drawBalancePuzzle } from './balance-puzzle.js';
import { drawFigureSequence } from './figure-sequence.js';
import { drawGridPuzzle } from './grid-puzzle.js';
import { drawMissingOperator } from './missing-operator.js';
import { drawNumberGrid } from './number-grid.js';
import { drawNumberSeries } from './number-series.js';
import { drawOddOneOut } from './odd-one-out.js';
import { type Generator, MAX_LEVEL, MIN_LEVEL, type Question, type QuestionType } from './question.js';
import { createRandom } from './random.js';

export { MAX_LEVEL, MIN_LEVEL, type Question, type QuestionType };

const MAX_SEED = 2 ** 32 - 1;

const GENERATORS: { [T in QuestionType]: Generator<T> } = {
  'grid-puzzle': drawGridPuzzle,
  'number-series': drawNumberSeries,
  'number-grid': drawNumberGrid,
  'odd-one-out': drawOddOneOut,
  'figure-sequence': drawFigureSequence,
  'balance-puzzle': drawBalancePuzzle,
  'missing-operator': drawMissingOperator
};

export const PRACTICE_TYPES = ['grid-puzzle', 'number-series', 'number-grid'] as const satisfies QuestionType[];
/** Kept out of practice, so a check measures reasoning and not familiarity with the question type. */
export const CHECK_TYPES = ['odd-one-out', 'figure-sequence', 'balance-puzzle', 'missing-operator'] as const satisfies QuestionType[];

/** The practice question that a type, level and seed always give. Refuses check types. */
export function practiceQuestion(type: string, level: number, seed: number): Question {
  return draw('practice', PRACTICE_TYPES, type, level, seed);
}

/** The check question that a type, level and seed always give. Refuses practice types. */
export function checkQuestion(type: string, level: number, seed: number): Question {
  return draw('check', CHECK_TYPES, type, level, seed);
}

function draw(use: string, types: readonly QuestionType[], asked: string, level: number, seed: number): Question {
  const type = types.find(known => known === asked);
  if (!type) throw new RangeError(`"${asked}" is not a ${use} question type`);
  if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) throw new RangeError(`Level ${level} is not a whole number from ${MIN_LEVEL} to ${MAX_LEVEL}`);
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) throw new RangeError(`Seed ${seed} is not a whole number from 0 to ${MAX_SEED}`);
  return { type, level, seed, ...GENERATORS[type](createRandom(`${type}:${level}:${seed}`), level) } as Question;
}
