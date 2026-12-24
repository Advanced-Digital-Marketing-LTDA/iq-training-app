import { type Cell, type Choice, choicesCosting, type Draft, NOTHING, placeAnswer, rulesOf, upTo } from './question.js';
import { type Random, redrawUntil } from './random.js';
import { edgeOf, firstOf, growLopsided, isConnected, isLopsided, mirrorShape, settle, turnKey, turnShape } from './shapes.js';

const FEWEST_SQUARES = 5;
const MOST_EXTRA_SQUARES = 5;
/** The shape asked about and two others, each with its mirror image. */
const SHAPES = 3;
const EIGHTHS = 8;

/** How the options are turned, in eighths of a circle. */
interface Turning extends Choice {
  turns: readonly number[];
}

const TURNINGS: readonly Turning[] = [
  { rules: ['turn'], cost: 1, turns: [2, 4, 6] },
  { rules: ['slant'], cost: 3, turns: [1, 3, 5, 7] }
];
/** The shapes differ by a square or two. */
const NEAR: Choice = { rules: ['near'], cost: 2 };

/** One name for a shape, its turns and its mirror image. */
const familyOf = (cells: readonly Cell[]) => firstOf([turnKey(cells), turnKey(mirrorShape(cells))]);

/** The shape with one square taken off and put back somewhere else, or null when that breaks it up. */
function moveSquare(random: Random, cells: readonly Cell[]): Cell[] | null {
  const taken = random.pick(cells);
  const rest = cells.filter(cell => cell !== taken);
  const moved = [...rest, random.pick(edgeOf(rest))];
  return isConnected(rest) && isLopsided(moved) ? settle(moved) : null;
}

export function drawMentalRotation(random: Random, level: number): Draft<'mental-rotation'> {
  const plans = TURNINGS.flatMap(turning => choicesCosting(level - turning.cost, [[NOTHING, NEAR], upTo(MOST_EXTRA_SQUARES, 'extra-square')]).map(rest => ({ turning, rest })));
  const { turning, rest } = random.pick(plans);
  const [closeness, extra] = rest;
  const squares = FEWEST_SQUARES + extra!.cost;
  const shapes = redrawUntil(random, 'three different shapes', () => {
    const first = growLopsided(random, squares);
    const drawn: (Cell[] | null)[] = closeness === NEAR ? [first, moveSquare(random, first), moveSquare(random, first)] : [first, growLopsided(random, squares), growLopsided(random, squares)];
    const found = drawn.filter(shape => shape !== null);
    // The first shape is the most like the others, so any of the three can be the one asked about.
    return new Set(found.map(familyOf)).size === SHAPES ? random.shuffle(found) : null;
  });
  // Each option lists its shape already turned by some quarters, so the squares alone don't match the question.
  const options = shapes.flatMap(shape => [shape, mirrorShape(shape)]).map(cells => {
    const quarters = random.int(1, 3);
    return { cells: turnShape(cells, quarters), turn: (random.pick(turning.turns) + EIGHTHS - 2 * quarters) % EIGHTHS };
  });
  const [right, ...wrong] = options;
  return { prompt: { cells: shapes[0]! }, ...placeAnswer(random, right!, wrong), rules: rulesOf([turning, ...rest]) };
}
