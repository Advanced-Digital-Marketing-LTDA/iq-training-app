import { eitherDirection, flip, rowsOf } from './grid.js';
import { numbersNear, WRONG_NUMBERS } from './numbers.js';
import { type Draft, placeAnswer } from './question.js';
import { type Random, redrawUntil } from './random.js';

const ADDED = 'then-add';
const MAX_ADDED = 9;
const MAX_FACTOR = 4;

/** A way to read the rows, or the columns, of a grid. */
interface Reading {
  cost: number;
  /** Every third number for the last line that the two finished lines support. */
  next(finished: readonly number[][], a: number, b: number): number[];
}

/** A reading that grids are drawn from. */
interface LineRule extends Reading {
  rules: readonly string[];
  drawRows(random: Random): number[][];
}

interface Operation {
  rule: string;
  cost: number;
  of(a: number, b: number): number;
}

const OPERATIONS: readonly Operation[] = [
  { rule: 'sum', cost: 2, of: (a, b) => a + b },
  // The gap between the two numbers, whichever is bigger.
  { rule: 'difference', cost: 3, of: (a, b) => Math.abs(a - b) },
  { rule: 'product', cost: 4, of: (a, b) => a * b }
];

/** Subtracting in a fixed order. Never drawn, but a grid that also reads this way must not have another answer. */
const ORDERED_DIFFERENCES: readonly Operation[] = [
  { rule: 'difference', cost: 3, of: (a, b) => a - b },
  { rule: 'difference', cost: 3, of: (a, b) => b - a }
];

const WEIGHTS = [[1, 2], [2, 1], [1, 3], [3, 1]] as const;

const drawPairs = (random: Random) => [0, 1, 2].map(() => [random.int(1, 12), random.int(1, 12)] as const);

const fits = (finished: readonly number[][], of: (a: number, b: number) => number) => finished.every(([a, b, c]) => of(a!, b!) === c);

/** The rules that work out one operation, then add a constant (1 for none) or multiply by one. */
function operationRules({ rule, cost, of }: Operation): LineRule[] {
  const variant = (extra: string[], extraCost: number, constants: readonly number[], apply: (value: number, constant: number) => number): LineRule => ({
    rules: [rule, ...extra],
    cost: cost + extraCost,
    drawRows: random => {
      const constant = random.pick(constants);
      return drawPairs(random).map(([a, b]) => [a, b, apply(of(a, b), constant)]);
    },
    next: (finished, a, b) => constants.filter(constant => fits(finished, (x, y) => apply(of(x, y), constant))).map(constant => apply(of(a, b), constant))
  });
  const added = Array.from({ length: MAX_ADDED }, (_, i) => i + 1).flatMap(size => [size, -size]);
  const factors = Array.from({ length: MAX_FACTOR - 1 }, (_, i) => i + 2);
  return [
    variant([], 0, [0], value => value),
    variant([ADDED], 3, added, (value, constant) => value + constant),
    variant(['then-multiply'], 6, factors, (value, constant) => value * constant)
  ];
}

const RULES: readonly LineRule[] = [
  {
    rules: ['step'],
    cost: 1,
    drawRows: random => {
      const step = random.pick([-1, 1]) * random.int(1, 12);
      return [0, 1, 2].map(() => {
        const start = random.int(1, 40);
        return [start, start + step, start + 2 * step];
      });
    },
    // Lines with even steps of their own read the same way as lines that share one step.
    next: (finished, a, b) => (fits(finished, (x, y) => 2 * y - x) ? [2 * b - a] : [])
  },
  ...OPERATIONS.flatMap(operationRules),
  {
    // One of the first two numbers counts two or three times.
    rules: ['weighted'],
    cost: 7,
    drawRows: random => {
      const [p, q] = random.pick(WEIGHTS);
      return drawPairs(random).map(([a, b]) => [a, b, p * a + q * b]);
    },
    next: (finished, a, b) => WEIGHTS.filter(([p, q]) => fits(finished, (x, y) => p * x + q * y)).map(([p, q]) => p * a + q * b)
  }
];

/** The third number depends on only one of the others: that number plus or times the same amount in every line, or two or three times it plus a small amount. */
const ONE_NUMBER: readonly Reading[] = [0, 1].flatMap((place): Reading[] => [
  {
    cost: 1,
    next: ([first, second], ...last) => {
      const added = first![2]! - first![place]!;
      return second![2]! - second![place]! === added ? [last[place]! + added] : [];
    }
  },
  {
    cost: 2,
    next: ([first, second], ...last) => {
      // Compared without dividing, which could round. A line that starts from 0 has no factor.
      const holds = first![place]! !== 0 && first![2]! * second![place]! === second![2]! * first![place]!;
      return holds ? [(last[place]! * first![2]!) / first![place]!] : [];
    }
  },
  ...[2, 3].map(factor => ({
    cost: 5,
    next: ([first, second]: readonly number[][], ...last: number[]) => {
      const [added, other] = [first!, second!].map(line => line[2]! - factor * line[place]!);
      return added === other && Math.abs(added!) <= MAX_ADDED ? [factor * last[place]! + added!] : [];
    }
  }))
]);

/** Every line adds up to the same total. */
const SAME_TOTAL: Reading = {
  cost: 3,
  next: ([first, second], a, b) => {
    const [total, other] = [first!, second!].map(line => line.reduce((sum, value) => sum + value, 0));
    return total === other ? [total! - a - b] : [];
  }
};

/** All the ways a person might read a grid, drawn from or not. */
const READINGS: readonly Reading[] = [...RULES, ...ORDERED_DIFFERENCES.flatMap(operationRules), ...ONE_NUMBER, SAME_TOTAL];

/** Every answer some rule supports, read across or down, with the rule's cost. */
function readings(cells: readonly number[]) {
  return [cells, flip(cells)].flatMap(grid => {
    const [first, second, last] = rowsOf(grid);
    return READINGS.flatMap(({ cost, next }) => next([first!, second!], last![0]!, last![1]!).map(value => ({ cost, value })));
  });
}

export function drawNumberGrid(random: Random, level: number): Draft<'number-grid'> {
  const used = random.pick(RULES.filter(({ cost }) => cost === level));
  const { cells, right, lastPair } = redrawUntil(random, 'cells with one reading', () => {
    const rows = used.drawRows(random);
    const all = eitherDirection(random, rows.flat());
    const answer = all.at(-1)!;
    const sound = answer >= WRONG_NUMBERS && all.every(value => value >= 0) && readings(all).every(({ cost, value }) => cost >= level && value === answer);
    return sound ? { cells: all.slice(0, -1), right: answer, lastPair: rows[2]! } : null;
  });
  // What the last line gives when the constant is forgotten. A forgotten factor is not offered, because the answer would stand
  // out as a multiple of it.
  const mistakes = used.rules[1] === ADDED ? OPERATIONS.filter(({ rule }) => rule === used.rules[0]).map(({ of }) => of(lastPair[0]!, lastPair[1]!)) : [];
  return { prompt: { cells }, ...placeAnswer(random, right, numbersNear(random, right, mistakes, WRONG_NUMBERS)), rules: used.rules.map(rule => ({ rule })) };
}
