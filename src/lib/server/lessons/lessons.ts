import type { Logger } from 'pino';
import type { AreaName } from '../questions/areas.js';
import { MAX_SEED, type PracticeQuestion, practiceQuestion, type PracticeType } from '../questions/index.js';
import { SHARED_NAMES } from '../questions/odd-word-out.js';
import type { Random } from '../questions/random.js';

type RulesByType = Partial<Record<PracticeType, readonly string[]>>;

export interface QuestionKey {
  type: PracticeType;
  level: number;
  seed: number;
}

interface Lesson {
  area: AreaName;
  /** The rules that a wrong answer can miss and that this lesson is about. */
  teaches: RulesByType;
  /** The question types it asks, each with the levels that have enough questions for it. */
  asks: Partial<Record<PracticeType, readonly number[]>>;
  /** Whether any question of the type will do, because its rules show only in the wrong answers. */
  asksAny?: true;
  /** The question that the lesson works through. Its words are in `#lib/lessons/lessons.json`. */
  example: QuestionKey;
}

const levels = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** The lessons in the order they are taught within an area. A lesson's questions need no rule that a later one teaches. */
export const LESSONS = {
  'one-feature': { area: 'patterns', teaches: { 'grid-puzzle': ['unchanged', 'shared'] }, asks: { 'grid-puzzle': levels(1, 3) }, example: { type: 'grid-puzzle', level: 3, seed: 4 } },
  'feature-step': { area: 'patterns', teaches: { 'grid-puzzle': ['step'] }, asks: { 'grid-puzzle': levels(2, 5) }, example: { type: 'grid-puzzle', level: 3, seed: 2 } },
  'each-once': { area: 'patterns', teaches: { 'grid-puzzle': ['each-once'] }, asks: { 'grid-puzzle': levels(3, 9) }, example: { type: 'grid-puzzle', level: 4, seed: 6 } },
  'add-marks': { area: 'patterns', teaches: { 'grid-puzzle': ['add'] }, asks: { 'grid-puzzle': levels(4, 9) }, example: { type: 'grid-puzzle', level: 5, seed: 37 } },
  'compare-marks': { area: 'patterns', teaches: { 'grid-puzzle': ['overlap', 'cancel'] }, asks: { 'grid-puzzle': levels(5, 10) }, example: { type: 'grid-puzzle', level: 6, seed: 21 } },
  'same-step': { area: 'numbers', teaches: { 'number-series': ['add', 'multiply'], 'number-grid': ['step'] }, asks: { 'number-series': [1, 2], 'number-grid': [1] }, example: { type: 'number-series', level: 2, seed: 4 } },
  'growing-step': { area: 'numbers', teaches: { 'number-series': ['growing-step'] }, asks: { 'number-series': [3] }, example: { type: 'number-series', level: 3, seed: 2 } },
  'two-series': { area: 'numbers', teaches: { 'number-series': ['interleave'] }, asks: { 'number-series': levels(3, 7) }, example: { type: 'number-series', level: 5, seed: 1 } },
  'from-before': { area: 'numbers', teaches: { 'number-series': ['sum-of-two', 'multiply-add'] }, asks: { 'number-series': levels(4, 10) }, example: { type: 'number-series', level: 5, seed: 9 } },
  'combine-line': { area: 'numbers', teaches: { 'number-grid': ['sum', 'difference', 'product', 'then-add', 'then-multiply', 'weighted'] }, asks: { 'number-grid': levels(2, 10) }, example: { type: 'number-grid', level: 5, seed: 2 } },
  'points-line': { area: 'numbers', teaches: { comparison: ['more', 'times'] }, asks: { comparison: levels(1, 7) }, example: { type: 'comparison', level: 3, seed: 2 } },
  'points-total': { area: 'numbers', teaches: { comparison: ['total'] }, asks: { comparison: levels(4, 10) }, example: { type: 'comparison', level: 4, seed: 0 } },
  'mirror-image': { area: 'spatial', teaches: { 'mental-rotation': ['mirror-image'] }, asks: { 'mental-rotation': levels(1, 10) }, asksAny: true, example: { type: 'mental-rotation', level: 3, seed: 1 } },
  'count-arms': { area: 'spatial', teaches: { 'mental-rotation': ['other-shape'] }, asks: { 'mental-rotation': levels(1, 10) }, asksAny: true, example: { type: 'mental-rotation', level: 4, seed: 1 } },
  'straight-fold': { area: 'spatial', teaches: { 'paper-folding': ['straight'] }, asks: { 'paper-folding': levels(1, 6) }, example: { type: 'paper-folding', level: 2, seed: 1 } },
  'corner-fold': { area: 'spatial', teaches: { 'paper-folding': ['corner'] }, asks: { 'paper-folding': levels(3, 10) }, example: { type: 'paper-folding', level: 3, seed: 3 } },
  chain: { area: 'logic', teaches: { syllogism: ['two-statements', 'three-statements', 'four-statements'] }, asks: { syllogism: levels(1, 6) }, example: { type: 'syllogism', level: 3, seed: 1 } },
  no: { area: 'logic', teaches: { syllogism: ['no'] }, asks: { syllogism: levels(3, 8) }, example: { type: 'syllogism', level: 3, seed: 6 } },
  'in-between': { area: 'logic', teaches: { ordering: ['before', 'between'] }, asks: { ordering: [1, 3, 5, 7] }, example: { type: 'ordering', level: 3, seed: 3 } },
  some: { area: 'logic', teaches: { syllogism: ['some'] }, asks: { syllogism: levels(5, 10) }, example: { type: 'syllogism', level: 5, seed: 7 } },
  'next-to': { area: 'logic', teaches: { ordering: ['beside', 'not-at'] }, asks: { ordering: levels(2, 10) }, example: { type: 'ordering', level: 4, seed: 15 } },
  'some-not': { area: 'logic', teaches: { syllogism: ['some-not'] }, asks: { syllogism: levels(4, 9) }, example: { type: 'syllogism', level: 4, seed: 1 } },
  'if-then': { area: 'logic', teaches: { deduction: ['forward', 'backward'] }, asks: { deduction: levels(1, 6) }, example: { type: 'deduction', level: 3, seed: 0 } },
  'either-or': { area: 'logic', teaches: { deduction: ['either', 'not-both'] }, asks: { deduction: levels(2, 10) }, example: { type: 'deduction', level: 4, seed: 56 } },
  'word-groups': { area: 'logic', teaches: { 'odd-word-out': SHARED_NAMES }, asks: { 'odd-word-out': levels(1, 10) }, example: { type: 'odd-word-out', level: 6, seed: 2 } }
} as const satisfies Record<string, Lesson>;

export type LessonName = keyof typeof LESSONS;
export const LESSON_NAMES = Object.keys(LESSONS) as LessonName[];

/** The lesson about a rule that an answer missed. */
export function lessonOf(logger: Logger, type: PracticeType, rule: string): LessonName {
  const lesson = LESSON_NAMES.find(name => {
    const { teaches }: Lesson = LESSONS[name];
    return teaches[type]?.includes(rule);
  });
  if (lesson) return lesson;
  const err = new Error(`No lesson for the ${type} rule "${rule}"`);
  logger.error({ type, rule, err }, 'Missed rule has no lesson');
  throw err;
}

/** Whether a question needs the rule of the lesson, and no rule that is taught only later. */
export function fits(name: LessonName, { type, rules }: Pick<PracticeQuestion, 'type' | 'rules'>): boolean {
  const { teaches, asksAny }: Lesson = LESSONS[name];
  const uses = (taught: RulesByType) => rules.some(({ rule }) => taught[type]?.includes(rule));
  const later = LESSON_NAMES.slice(LESSON_NAMES.indexOf(name) + 1);
  return (asksAny || uses(teaches)) && !later.some(other => uses(LESSONS[other].teaches));
}

/** At the levels of a lesson, at least one question in twenty fits it. */
const MOST_DRAWS = 1000;

/** A question for the lesson, at its level nearest to the one wanted for the type. */
export async function drawLessonQuestion(random: Random, logger: Logger, name: LessonName, wantedFor: (type: PracticeType) => number | Promise<number>): Promise<QuestionKey> {
  const { asks }: Lesson = LESSONS[name];
  const type = random.pick(Object.keys(asks) as PracticeType[]);
  const wanted = await wantedFor(type);
  const level = asks[type]!.reduce((best, next) => (Math.abs(next - wanted) < Math.abs(best - wanted) ? next : best));
  for (let draws = 1; draws <= MOST_DRAWS; draws++) {
    const seed = random.int(0, MAX_SEED);
    if (!fits(name, practiceQuestion(logger, type, level, seed))) continue;
    logger.debug({ lesson: name, type, wanted, questionLevel: level, draws }, 'Lesson question drawn');
    return { type, level, seed };
  }
  const err = new Error(`No ${type} question of level ${level} for the lesson "${name}"`);
  logger.error({ lesson: name, type, wanted, questionLevel: level, err }, 'Lesson question could not be drawn');
  throw err;
}
