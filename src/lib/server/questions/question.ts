import type { Attribute, Figure } from './figure.js';
import type { Random } from './random.js';

export const MIN_LEVEL = 1;
export const MAX_LEVEL = 10;

export type Operator = '+' | '−' | '×' | '÷';

/** One balanced scale: the symbols on each side, repeated as often as they appear. */
export interface Scale {
  left: number[];
  right: number[];
}

/** What each question type shows, and what one of its options is. */
export interface Contents {
  /** Eight figures of a three-by-three grid, row by row; the last is missing. */
  'grid-puzzle': { prompt: { figures: Figure[] }; option: Figure };
  /** Six figures in a line; the seventh is missing. */
  'figure-sequence': { prompt: { figures: Figure[] }; option: Figure };
  /** The options are the figures themselves. */
  'odd-one-out': { prompt: { figures: Figure[] }; option: Figure };
  /** An option holds the next `missing` numbers. */
  'number-series': { prompt: { terms: number[]; missing: number }; option: number[] };
  /** Eight numbers of a three-by-three grid, row by row; the last is missing. */
  'number-grid': { prompt: { cells: number[] }; option: number };
  /** How many `unit` symbols balance the `weigh` symbols, given that every scale is level. */
  'balance-puzzle': { prompt: { scales: Scale[]; weigh: number[]; unit: number }; option: number };
  /** The operators that belong between the numbers; × and ÷ are worked out before + and −. */
  'missing-operator': { prompt: { numbers: number[]; result: number }; option: Operator[] };
}

export type QuestionType = keyof Contents;

/** A rule the question uses. Figure rules also name the feature they govern. */
export interface RuleUse {
  rule: string;
  attribute?: Attribute;
}

/** What a generator makes. The level is the total cost of the rules, so harder means more rules or harder kinds. */
export interface Draft<T extends QuestionType> {
  prompt: Contents[T]['prompt'];
  options: Contents[T]['option'][];
  /** Position of the right option. */
  answer: number;
  rules: RuleUse[];
}

export type Generator<T extends QuestionType> = (random: Random, level: number) => Draft<T>;

export type QuestionOf<T extends QuestionType> = { type: T; level: number; seed: number } & Draft<T>;

export type Question = { [T in QuestionType]: QuestionOf<T> }[QuestionType];

/** Shuffles the right answer in among the wrong ones, and refuses options that repeat. */
export function placeAnswer<T>(random: Random, right: T, wrong: readonly T[]): { options: T[]; answer: number } {
  const options = random.shuffle([right, ...wrong]);
  if (new Set(options.map(option => JSON.stringify(option))).size < options.length) throw new Error(`Repeated options for ${random.key}: ${JSON.stringify(options)}`);
  const answer = options.indexOf(right);
  if (answer < 0) throw new Error(`No right answer for ${random.key}: ${String(right)}`);
  return { options, answer };
}

/** The items at even places, or at odd places when `start` is 1. */
export function everyOther<T>(items: readonly T[], start: number): T[] {
  return items.filter((_, i) => i % 2 === start);
}

/** Every ordered way to use one to `most` of the rules so that their costs add up to the level. */
export function plansCosting<R extends { cost: number }>(level: number, rules: readonly R[], most: number): R[][] {
  if (level === 0) return [[]];
  if (most === 0) return [];
  return rules.filter(({ cost }) => cost <= level).flatMap(rule => plansCosting(level - rule.cost, rules, most - 1).map(rest => [rule, ...rest]));
}
