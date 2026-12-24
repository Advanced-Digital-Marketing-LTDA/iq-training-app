import { type Cell, type Choice, choicesCosting, type Draft, NOTHING, placeAnswer, rulesOf, upTo } from './question.js';
import { type Random, redrawUntil } from './random.js';
import { edgeOf, growLopsided, isConnected, isLopsided, mirrorShape, settle, turnKey } from './shapes.js';

const FEWEST_SQUARES = 5;
const MOST_EXTRA_SQUARES = 5;
/** The shape asked about and two others, each with its mirror image. */
const SHAPES = 3;

/** How the options are turned, in eighths of a circle. */
interface Turning extends Choice {
  turns: readonly number[];
}

const TURNINGS: readonly Turning[] = [
  { rules: ['turn'], cost: 1, turns: [2, 4, 6] },
  { rules: ['slant'], cost: 3, turns: [1, 3, 5, 7] }
];
/** The other shapes differ from the one asked about by a single square. */
const NEAR: Choice = { rules: ['near'], cost: 2 };

/** One name for a shape, its turns and its mirror image. */
const familyOf = (cells: readonly Cell[]) => [turnKey(cells), turnKey(mirrorShape(cells))].sort()[0]!;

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
    const asked = growLopsided(random, squares);
    const others = Array.from({ length: SHAPES - 1 }, () => (closeness === NEAR ? moveSquare(random, asked) : growLopsided(random, squares)));
    const drawn = [asked, ...others].filter(shape => shape !== null);
    return new Set(drawn.map(familyOf)).size === SHAPES ? drawn : null;
  });
  const options = shapes.flatMap(shape => [shape, mirrorShape(shape)]).map(cells => ({ cells, turn: random.pick(turning.turns) }));
  const [right, ...wrong] = options;
  return { prompt: { cells: shapes[0]! }, ...placeAnswer(random, right!, wrong), rules: rulesOf([turning, ...rest]) };
}
