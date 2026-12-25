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

/** A square of a flat shape. x grows to the right and y grows downwards. */
export interface Cell {
  x: number;
  y: number;
}

/** A flat shape, drawn turned clockwise by `turn` eighths of a circle. */
export interface TurnedShape {
  cells: Cell[];
  turn: number;
}

/** One fold: the paper on one side of a straight line goes over onto the other side. */
export interface Fold {
  /** What stays the same along the line: a column, a row, or a diagonal in one of two directions. */
  line: 'x' | 'y' | 'x+y' | 'x-y';
  /** Where the line runs. Halfway between two columns or rows ends in .5. */
  at: number;
  /** Which side goes over: where the value is more than `at`, or less. */
  over: 'more' | 'less';
}

/** A symbol on a face of a cube, turned clockwise by quarters of a circle. */
export interface Face {
  symbol: number;
  turn: number;
}

/** The three faces of a cube that show when it is seen from above one corner. */
export interface CubeView {
  top: Face;
  front: Face;
  right: Face;
}

/** What a statement says about two groups of people, such as "all painters are sailors". */
export interface Statement {
  form: 'all' | 'no' | 'some' | 'some-not';
  subject: string;
  object: string;
}

/** What is known about people standing in a line, from left to right. */
export type Clue =
  /** Somewhere to the left of the other, not always next to them. */
  | { kind: 'before'; name: string; other: string }
  /** Right next to each other, on either side. */
  | { kind: 'beside'; name: string; other: string }
  /** Somewhere between the two others, in either order and not always next to them. */
  | { kind: 'between'; name: string; others: [string, string] }
  /** Not at this place, counted from 1 at the left. */
  | { kind: 'not-at'; name: string; place: number };

/** Something true or not of one side of a card. "early" letters come before N, and "high" numbers are more than 50. */
export interface Trait {
  trait: 'vowel' | 'early' | 'even' | 'high';
  not: boolean;
}

/** One trait, or two joined by "and" or "or" (one of them or both). One trait always has "and". */
export interface Condition {
  side: 'letter' | 'number';
  traits: Trait[];
  join: 'and' | 'or';
}

/**
 * A rule about every card: "if first then second", "first only if second", "no card with first has second", or "first unless second".
 * The last one says that a card without the second has the first, and nothing about a card with the second.
 */
export interface CardRule {
  form: 'if-then' | 'only-if' | 'no-has' | 'unless';
  first: Condition;
  second: Condition;
}

/** Somebody who is coming, or not. */
export interface Attendance {
  name: string;
  isComing: boolean;
}

/** What is known about who is coming. "either" allows both, and "not-both" allows neither. */
export type AttendanceClue = { form: 'fact'; first: Attendance } | { form: 'if' | 'either' | 'not-both'; first: Attendance; second: Attendance };

/** What is known about the points that people have. */
export type PointsClue =
  | { kind: 'more' | 'fewer'; name: string; other: string; by: number }
  | { kind: 'times'; name: string; other: string; times: number }
  | { kind: 'total'; names: [string, string]; total: number }
  | { kind: 'known'; name: string; points: number };

export type PointsPlace = 'most' | 'fewest' | 'second-most';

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
  /** The right option is the shape turned; the mirror image is a wrong one. */
  'mental-rotation': { prompt: { cells: Cell[] }; option: TurnedShape };
  /** A square sheet, `size` cells wide, folded in order and then punched. An option lists the holes after it is opened. */
  'paper-folding': { prompt: { size: number; folds: Fold[]; punches: Cell[] }; option: Cell[] };
  /** The net folds away from the viewer, so the symbols end up outside. Symbols that are not `directed` look the same however they are turned. */
  'cube-net': { prompt: { faces: (Face & { cell: Cell })[]; directed: boolean }; option: CubeView };
  /** The pieces make one of the shapes. They can be turned but not flipped. */
  'shape-assembly': { prompt: { pieces: Cell[][] }; option: Cell[] };
  /** The right option must be true when the statements are. A group may have nobody in it. */
  syllogism: { prompt: { statements: Statement[] }; option: Statement };
  /** Who stands at `place`, counted from 1 at the left. The names are in no special order. */
  ordering: { prompt: { names: string[]; clues: Clue[]; place: number }; option: string };
  /** Who is at that place when everyone's points are compared. No two people have as many. The names are in no special order. */
  comparison: { prompt: { names: string[]; clues: PointsClue[]; place: PointsPlace }; option: string };
  /** The right option must be true when the clues are. */
  deduction: { prompt: { clues: AttendanceClue[] }; option: Attendance };
  /** Four of the words belong together. The options are the words themselves. */
  'odd-word-out': { prompt: { words: string[] }; option: string };
  /** The third word goes with the right option as the first word goes with the second. */
  analogy: { prompt: { pair: [string, string]; word: string }; option: string };
  /** Every card has a letter on one side and a number on the other. An option lists the places of the cards to turn over to find out if the rule is broken. */
  'rule-testing': { prompt: { rule: CardRule; cards: (string | number)[] }; option: number[] };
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

/** Something that makes a question harder by its cost, named by the rules it adds. */
export interface Choice {
  rules: readonly string[];
  cost: number;
}

export const NOTHING: Choice = { rules: [], cost: 0 };

/** The same rule none to `most` times, at a cost of one each. */
export function upTo(most: number, rule: string): Choice[] {
  return Array.from({ length: most + 1 }, (_, times) => ({ rules: new Array<string>(times).fill(rule), cost: times }));
}

/** Every way to take one choice from each group so that their costs add up to the level. */
export function choicesCosting<C extends Choice>(level: number, groups: readonly (readonly C[])[]): C[][] {
  const [group, ...rest] = groups;
  if (group === undefined) return level === 0 ? [[]] : [];
  return group.flatMap(choice => choicesCosting(level - choice.cost, rest).map(others => [choice, ...others]));
}

export const rulesOf = (choices: readonly Choice[]): RuleUse[] => choices.flatMap(({ rules }) => rules.map(rule => ({ rule })));
