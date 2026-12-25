import type { Logger } from 'pino';
import { drawAnalogy } from './analogy.js';
import { drawBalancePuzzle } from './balance-puzzle.js';
import { drawComparison } from './comparison.js';
import { drawCubeNet } from './cube-net.js';
import { drawDeduction } from './deduction.js';
import { drawFigureSequence } from './figure-sequence.js';
import { drawGridPuzzle } from './grid-puzzle.js';
import { makeQuestion } from './make-question.js';
import { drawMentalRotation } from './mental-rotation.js';
import { drawMissingOperator } from './missing-operator.js';
import { drawNumberGrid } from './number-grid.js';
import { drawNumberSeries } from './number-series.js';
import { drawOddOneOut } from './odd-one-out.js';
import { drawOddWordOut } from './odd-word-out.js';
import { drawOrdering } from './ordering.js';
import { drawPaperFolding } from './paper-folding.js';
import { type Generator, MAX_LEVEL, MIN_LEVEL, type Question, type QuestionOf, type QuestionType } from './question.js';
import { drawRuleTesting } from './rule-testing.js';
import { drawShapeAssembly } from './shape-assembly.js';
import { drawSyllogism } from './syllogism.js';

export { MAX_LEVEL, MIN_LEVEL, type Question, type QuestionType };

export const MAX_SEED = 2 ** 32 - 1;

type Ask<T extends QuestionType> = (logger: Logger, level: number, seed: number) => QuestionOf<T>;

/** Ties a type to its generator, so that a generator for another type does not compile. */
const asks = <T extends QuestionType>(type: T, generate: Generator<T>): Ask<T> => (logger, level, seed) => makeQuestion(logger, type, level, seed, generate);

const QUESTIONS: { [T in QuestionType]: Ask<T> } = {
  'grid-puzzle': asks('grid-puzzle', drawGridPuzzle),
  'number-series': asks('number-series', drawNumberSeries),
  'number-grid': asks('number-grid', drawNumberGrid),
  'odd-one-out': asks('odd-one-out', drawOddOneOut),
  'figure-sequence': asks('figure-sequence', drawFigureSequence),
  'balance-puzzle': asks('balance-puzzle', drawBalancePuzzle),
  'missing-operator': asks('missing-operator', drawMissingOperator),
  'mental-rotation': asks('mental-rotation', drawMentalRotation),
  'paper-folding': asks('paper-folding', drawPaperFolding),
  'cube-net': asks('cube-net', drawCubeNet),
  'shape-assembly': asks('shape-assembly', drawShapeAssembly),
  syllogism: asks('syllogism', drawSyllogism),
  ordering: asks('ordering', drawOrdering),
  comparison: asks('comparison', drawComparison),
  deduction: asks('deduction', drawDeduction),
  'odd-word-out': asks('odd-word-out', drawOddWordOut),
  analogy: asks('analogy', drawAnalogy),
  'rule-testing': asks('rule-testing', drawRuleTesting)
};

export const PRACTICE_TYPES = ['grid-puzzle', 'number-series', 'number-grid', 'mental-rotation', 'paper-folding', 'syllogism', 'ordering', 'comparison', 'deduction', 'odd-word-out'] as const satisfies QuestionType[];
export type PracticeType = (typeof PRACTICE_TYPES)[number];
export type PracticeQuestion = Extract<Question, { type: PracticeType }>;
/** Kept out of practice, so a check measures reasoning and not familiarity with the question type. */
export const CHECK_TYPES = ['odd-one-out', 'figure-sequence', 'balance-puzzle', 'missing-operator', 'cube-net', 'shape-assembly', 'analogy', 'rule-testing'] as const satisfies QuestionType[];
export type CheckType = (typeof CHECK_TYPES)[number];
export type CheckQuestion = Extract<Question, { type: CheckType }>;

/** The practice question that a type, level and seed always give. Refuses check types. */
export function practiceQuestion(logger: Logger, type: string, level: number, seed: number): PracticeQuestion {
  // The list of types handed over is what narrows the question.
  return ask(logger, 'practice', PRACTICE_TYPES, type, level, seed) as PracticeQuestion;
}

/** The check question that a type, level and seed always give. Refuses practice types. */
export function checkQuestion(logger: Logger, type: string, level: number, seed: number): CheckQuestion {
  return ask(logger, 'check', CHECK_TYPES, type, level, seed) as CheckQuestion;
}

function ask(logger: Logger, use: string, types: readonly QuestionType[], asked: string, level: number, seed: number): Question {
  const refuse = (reason: string): never => {
    const err = new RangeError(reason);
    logger.warn({ type: asked, questionLevel: level, seed, err }, 'Question refused');
    throw err;
  };
  const type = types.find(known => known === asked) ?? refuse(`"${asked}" is not a ${use} question type`);
  if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) refuse(`Level ${level} is not a whole number from ${MIN_LEVEL} to ${MAX_LEVEL}`);
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) refuse(`Seed ${seed} is not a whole number from 0 to ${MAX_SEED}`);
  return QUESTIONS[type](logger, level, seed);
}
