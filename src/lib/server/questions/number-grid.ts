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

const inWholeNumbers = (a: number, b: number) => (b > 0 && a % b === 0 ? a / b : Number.NaN);

/** Operations a person might see. Never drawn, but a grid that also reads this way must not have another answer. */
const SEEN_OPERATIONS: readonly Operation[] = [
  { rule: 'difference', cost: 3, of: (a, b) => a - b },
  { rule: 'difference', cost: 3, of: (a, b) => b - a },
  { rule: 'larger', cost: 2, of: Math.max },
  { rule: 'smaller', cost: 2, of: Math.min },
  { rule: 'divide', cost: 4, of: inWholeNumbers },
  { rule: 'divide', cost: 4, of: (a, b) => inWholeNumbers(b, a) }
];

const WEIGHTS = [[1, 2], [2, 1], [1, 3], [3, 1]] as const;

const drawPairs = (random: Random) => [0, 1, 2].map(() => [random.int(1, 12), random.int(1, 12)] as const);

const fits = (finished: readonly number[][], of: (a: number, b: number) => number) => finished.every(([a, b, c]) => of(a!, b!) === c);

/** What the last line gives when every finished line adds the same amount to `of`, however big that amount is. */
function addsTheSame([first, second]: readonly number[][], of: (a: number, b: number) => number, a: number, b: number): number[] {
  const [added, other] = [first!, second!].map(line => line[2]! - of(line[0]!, line[1]!));
  return added === other ? [of(a, b) + added!] : [];
}

/** What the last line gives when every finished line multiplies `of` by the same amount, a fraction included. A line where `of` gives 0 fits any amount. */
function multipliesTheSame([first, second]: readonly number[][], of: (a: number, b: number) => number, a: number, b: number): number[] {
  const [one, two] = [first!, second!].map(line => ({ from: of(line[0]!, line[1]!), to: line[2]! }));
  const shown = one!.from === 0 ? two! : one!;
  // Compared without dividing, which could round.
  return shown.from !== 0 && one!.to * two!.from === two!.to * one!.from ? [(of(a, b) * shown.to) / shown.from] : [];
}

/** What the last line gives when `of` and the third number multiply to the same amount in every finished line. */
function sameProduct([first, second]: readonly number[][], of: (a: number, b: number) => number, a: number, b: number): number[] {
  const [product, other] = [first!, second!].map(line => of(line[0]!, line[1]!) * line[2]!);
  const last = of(a, b);
  return product === other && last !== 0 ? [product! / last] : [];
}

/** The ways to read one operation: on its own, with an amount added after it, or multiplied by one. */
function operationReadings({ cost, of }: Operation) {
  return {
    alone: { cost, next: (finished, a, b) => (fits(finished, of) ? [of(a, b)] : []) },
    added: { cost: cost + 3, next: (finished, a, b) => addsTheSame(finished, of, a, b) },
    multiplied: { cost: cost + 6, next: (finished, a, b) => multipliesTheSame(finished, of, a, b) }
  } satisfies Record<string, Reading>;
}

/** The rules that work out one operation, then add a constant or multiply by one. */
function operationRules(operation: Operation): LineRule[] {
  const { rule, of } = operation;
  const { alone, added, multiplied } = operationReadings(operation);
  const rowsWith = (random: Random, apply: (value: number) => number) => drawPairs(random).map(([a, b]) => [a, b, apply(of(a, b))]);
  return [
    { ...alone, rules: [rule], drawRows: random => rowsWith(random, value => value) },
    {
      ...added,
      rules: [rule, ADDED],
      drawRows: random => {
        const constant = random.pick([-1, 1]) * random.int(1, MAX_ADDED);
        return rowsWith(random, value => value + constant);
      }
    },
    {
      ...multiplied,
      rules: [rule, 'then-multiply'],
      drawRows: random => {
        const factor = random.int(2, MAX_FACTOR);
        return rowsWith(random, value => value * factor);
      }
    }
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

/**
 * The third number depends on only one of the others: that number plus or times the same amount in every line, the same total
 * or product with it, its square, or two, three or four times it plus the same amount.
 */
const ONE_NUMBER: readonly Reading[] = [(a: number) => a, (_: number, b: number) => b].flatMap((one): Reading[] => [
  { cost: 2, next: (finished, a, b) => multipliesTheSame(finished, one, a, b) },
  { cost: 4, next: (finished, a, b) => sameProduct(finished, one, a, b) },
  { cost: 4, next: (finished, a, b) => (fits(finished, (x, y) => one(x, y) ** 2) ? [one(a, b) ** 2] : []) },
  ...[
    { factor: 1, cost: 1 },
    { factor: -1, cost: 3 },
    { factor: 2, cost: 5 },
    { factor: 3, cost: 5 },
    { factor: 4, cost: 5 }
  ].map(({ factor, cost }): Reading => ({ cost, next: (finished, a, b) => addsTheSame(finished, (x, y) => factor * one(x, y), a, b) }))
]);

/** Every line adds up to the same total. */
const SAME_TOTAL: Reading = { cost: 3, next: (finished, a, b) => addsTheSame(finished, (x, y) => -x - y, a, b) };

/** All the ways a person might read a grid, drawn from or not. */
const READINGS: readonly Reading[] = [...RULES, ...SEEN_OPERATIONS.flatMap(operation => Object.values(operationReadings(operation))), ...ONE_NUMBER, SAME_TOTAL];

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
    const found = readings(all);
    const sound =
      answer >= WRONG_NUMBERS &&
      all.every(value => value >= 0) &&
      found.some(({ cost }) => cost === level) &&
      found.every(({ cost, value }) => cost >= level && value === answer);
    return sound ? { cells: all.slice(0, -1), right: answer, lastPair: rows[2]! } : null;
  });
  // What the last line gives when the constant is forgotten. A forgotten factor is not offered, because the answer would stand
  // out as a multiple of it.
  const mistakes = used.rules[1] === ADDED ? OPERATIONS.filter(({ rule }) => rule === used.rules[0]).map(({ of }) => of(lastPair[0]!, lastPair[1]!)) : [];
  return { prompt: { cells }, ...placeAnswer(random, right, numbersNear(random, right, mistakes, WRONG_NUMBERS)), rules: used.rules.map(rule => ({ rule })) };
}
