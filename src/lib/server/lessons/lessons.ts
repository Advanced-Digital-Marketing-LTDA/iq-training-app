import type { Logger } from 'pino';
import type { AreaName } from '../questions/areas.js';
import { MAX_LEVEL, MAX_SEED, MIN_LEVEL, type PracticeQuestion, practiceQuestion, type PracticeType } from '../questions/index.js';
import type { Random } from '../questions/random.js';

type RulesByType = Partial<Record<PracticeType, readonly string[]>>;

export interface QuestionKey {
  type: PracticeType;
  level: number;
  seed: number;
}

interface Lesson {
  area: AreaName;
  /** The lowest level with enough questions that use the rule. Level 1 when it is left out. */
  from?: number;
  /** The rules that a wrong answer can miss and that this lesson is about. */
  teaches: RulesByType;
  /** The rules that a question of the lesson uses, where they are not the ones above. Any question of a type with none listed will do. */
  asks?: RulesByType;
  /** The question that the lesson works through. Its words are in `#lib/lessons/words.js`. */
  example: QuestionKey;
}

/** The lessons in the order they are taught within an area. */
export const LESSONS = {
  'one-feature': { area: 'patterns', teaches: { 'grid-puzzle': ['unchanged', 'shared'] }, asks: { 'grid-puzzle': ['shared'] }, example: { type: 'grid-puzzle', level: 3, seed: 4 } },
  'feature-step': { area: 'patterns', from: 2, teaches: { 'grid-puzzle': ['step'] }, example: { type: 'grid-puzzle', level: 3, seed: 2 } },
  'each-once': { area: 'patterns', from: 3, teaches: { 'grid-puzzle': ['each-once'] }, example: { type: 'grid-puzzle', level: 4, seed: 6 } },
  'add-marks': { area: 'patterns', from: 4, teaches: { 'grid-puzzle': ['add'] }, example: { type: 'grid-puzzle', level: 5, seed: 37 } },
  'compare-marks': { area: 'patterns', from: 5, teaches: { 'grid-puzzle': ['overlap', 'cancel'] }, example: { type: 'grid-puzzle', level: 6, seed: 21 } },
  'same-step': { area: 'numbers', teaches: { 'number-series': ['add', 'multiply'], 'number-grid': ['step'] }, example: { type: 'number-series', level: 2, seed: 4 } },
  'growing-step': { area: 'numbers', from: 3, teaches: { 'number-series': ['growing-step'] }, example: { type: 'number-series', level: 3, seed: 2 } },
  'two-series': { area: 'numbers', from: 3, teaches: { 'number-series': ['interleave'] }, example: { type: 'number-series', level: 5, seed: 1 } },
  'from-before': { area: 'numbers', from: 4, teaches: { 'number-series': ['sum-of-two', 'multiply-add'] }, example: { type: 'number-series', level: 5, seed: 9 } },
  'combine-line': { area: 'numbers', from: 2, teaches: { 'number-grid': ['sum', 'difference', 'product', 'then-add', 'then-multiply', 'weighted'] }, example: { type: 'number-grid', level: 5, seed: 2 } },
  'mirror-image': { area: 'spatial', teaches: { 'mental-rotation': ['mirror-image'] }, asks: { 'mental-rotation': [] }, example: { type: 'mental-rotation', level: 3, seed: 1 } },
  'count-arms': { area: 'spatial', teaches: { 'mental-rotation': ['other-shape'] }, asks: { 'mental-rotation': [] }, example: { type: 'mental-rotation', level: 4, seed: 1 } },
  'straight-fold': { area: 'spatial', teaches: { 'paper-folding': ['straight'] }, example: { type: 'paper-folding', level: 2, seed: 1 } },
  'corner-fold': { area: 'spatial', from: 3, teaches: { 'paper-folding': ['corner'] }, example: { type: 'paper-folding', level: 3, seed: 3 } },
  chain: { area: 'logic', teaches: { syllogism: ['two-statements', 'three-statements', 'four-statements'] }, example: { type: 'syllogism', level: 3, seed: 1 } },
  no: { area: 'logic', from: 3, teaches: { syllogism: ['no'] }, example: { type: 'syllogism', level: 3, seed: 6 } },
  'in-between': { area: 'logic', teaches: { ordering: ['before', 'between'] }, example: { type: 'ordering', level: 3, seed: 3 } },
  some: { area: 'logic', from: 5, teaches: { syllogism: ['some'] }, example: { type: 'syllogism', level: 5, seed: 7 } },
  'next-to': { area: 'logic', from: 2, teaches: { ordering: ['beside', 'not-at'] }, example: { type: 'ordering', level: 4, seed: 15 } },
  'some-not': { area: 'logic', from: 4, teaches: { syllogism: ['some-not'] }, example: { type: 'syllogism', level: 4, seed: 1 } }
} as const satisfies Record<string, Lesson>;

export type LessonName = keyof typeof LESSONS;
export const LESSON_NAMES = Object.keys(LESSONS) as LessonName[];

/** The lesson about a rule that an answer missed. */
export function lessonOf(type: PracticeType, rule: string): LessonName {
  const lesson = LESSON_NAMES.find(name => {
    const { teaches }: Lesson = LESSONS[name];
    return teaches[type]?.includes(rule);
  });
  if (!lesson) throw new Error(`No lesson for the ${type} rule "${rule}"`);
  return lesson;
}

const askedBy = (name: LessonName): RulesByType => {
  const { teaches, asks = teaches }: Lesson = LESSONS[name];
  return asks;
};

/** Whether a question needs the rule of the lesson. */
export function fits(name: LessonName, { type, rules }: Pick<PracticeQuestion, 'type' | 'rules'>): boolean {
  const asked = askedBy(name)[type];
  return asked !== undefined && (asked.length === 0 || rules.some(({ rule }) => asked.includes(rule)));
}

/** How many questions of a level are drawn before the next nearest level gets its turn. */
const TRIES = 40;
const LEVELS = Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => MIN_LEVEL + i);

/** A question for the lesson at the level wanted for its type, or at the nearest level where the rule comes up. */
export async function drawLessonQuestion(random: Random, logger: Logger, name: LessonName, wantedFor: (type: PracticeType) => number | Promise<number>): Promise<QuestionKey> {
  const type = random.pick(Object.keys(askedBy(name)) as PracticeType[]);
  const { from = MIN_LEVEL }: Lesson = LESSONS[name];
  const wanted = Math.max(from, await wantedFor(type));
  for (const level of LEVELS.toSorted((a, b) => Math.abs(a - wanted) - Math.abs(b - wanted))) {
    for (let i = 0; i < TRIES; i++) {
      const seed = random.int(0, MAX_SEED);
      if (fits(name, practiceQuestion(logger, type, level, seed))) return { type, level, seed };
    }
  }
  throw new Error(`No ${type} question for the lesson "${name}"`);
}
