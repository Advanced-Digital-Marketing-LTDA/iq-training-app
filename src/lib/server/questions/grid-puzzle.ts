import { allEqual, type Attribute, drawPicture, drawStep, type FigureRule, type Reading, stepsOf, valuesOf, wrap } from './figure.js';
import { eitherDirection, flip, rowsOf } from './grid.js';
import type { Draft } from './question.js';
import type { Random } from './random.js';

const ALL: readonly Attribute[] = ['shape', 'count', 'shade', 'angle', 'marks'];

type Combine = (a: number, b: number) => number;

/** A rule that runs along each row, or down each column. */
function lineRule(
  rule: string,
  cost: number,
  attributes: readonly Attribute[],
  drawRows: (random: Random, attribute: Attribute) => number[][],
  holds: (rows: number[][], attribute: Attribute) => boolean
): FigureRule {
  return {
    rule,
    cost,
    attributes,
    draw: (random, attribute) => eitherDirection(random, drawRows(random, attribute).flat()),
    holds: (cells, attribute) => holds(rowsOf(cells), attribute) || holds(rowsOf(flip(cells)), attribute)
  };
}

const drawThree = (random: Random, attribute: Attribute) => random.shuffle(valuesOf(attribute)).slice(0, 3);

const combine = (rule: string, cost: number, of: Combine) =>
  lineRule(
    rule,
    cost,
    ['marks'],
    random =>
      [0, 1, 2].map(() => {
        const [a, b] = [random.pick(valuesOf('marks')), random.pick(valuesOf('marks'))];
        return [a, b, of(a, b)];
      }),
    rows => rows.every(([a, b, c]) => of(a!, b!) === c)
  );

const add: Combine = (a, b) => a | b;
const overlap: Combine = (a, b) => a & b;
const cancel: Combine = (a, b) => a ^ b;

const RULES: readonly FigureRule[] = [
  // Every row, or every column, shares one value.
  lineRule('shared', 1, ALL, (random, attribute) => drawThree(random, attribute).map(value => [value, value, value]), rows => rows.every(allEqual)),
  // The value moves by the same amount from cell to cell; for angles this is a rotation.
  lineRule(
    'step',
    2,
    ['count', 'shade', 'angle'],
    (random, attribute) => {
      const step = drawStep(random);
      return [0, 1, 2].map(() => {
        const start = random.pick(valuesOf(attribute));
        return [0, 1, 2].map(i => wrap(start + i * step, attribute));
      });
    },
    (rows, attribute) => allEqual(rows.flatMap(row => stepsOf(row, attribute)))
  ),
  // Three values, each once in every row and every column.
  lineRule(
    'each-once',
    3,
    ALL,
    (random, attribute) => {
      const values = drawThree(random, attribute);
      return random.shuffle([0, 1, 2]).map(shift => [0, 1, 2].map(i => values[(i + shift) % 3]!));
    },
    rows => new Set(rows.flat()).size === 3 && [...rows, ...rowsOf(flip(rows.flat()))].every(line => new Set(line).size === 3)
  ),
  // The third picture is the first two laid over each other, what they have in common, or what only one of them has.
  combine('add', 3, add),
  combine('overlap', 4, overlap),
  combine('cancel', 5, cancel)
];

/** A way to read every row, or every column, that is never drawn but must not give another answer. */
const lineReading = (cost: number, attributes: readonly Attribute[], holds: (row: number[]) => boolean): Reading => ({
  cost,
  attributes,
  holds: cells => [cells, flip(cells)].some(grid => rowsOf(grid).every(holds))
});

const ALSO_READ: readonly Reading[] = [
  // The third figure repeats the first or the second.
  lineReading(1, ALL, ([a, , c]) => a === c),
  lineReading(1, ALL, ([, b, c]) => b === c),
  // One figure, always in the same place, has as many as the other two together.
  ...[0, 1, 2].map(whole => lineReading(3, ['count'], row => row.reduce((sum, count) => sum + count, 0) === 2 * row[whole]!)),
  // The marks of one figure are taken away from the other.
  lineReading(3, ['marks'], ([a, b, c]) => (a! & ~b!) === c),
  lineReading(3, ['marks'], ([a, b, c]) => (b! & ~a!) === c)
];

/** What each way of combining gives for the last row and the last column. */
function wrongCombinations(marks: readonly number[]): number[] {
  return [[marks[6]!, marks[7]!], [marks[2]!, marks[5]!]].flatMap(([a, b]) => [add, overlap, cancel].map(of => of(a!, b!)));
}

export function drawGridPuzzle(random: Random, level: number): Draft<'grid-puzzle'> {
  return drawPicture(random, level, RULES, ALSO_READ, 9, wrongCombinations);
}
