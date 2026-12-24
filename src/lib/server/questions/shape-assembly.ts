import { type Cell, type Choice, choicesCosting, type Draft, NOTHING, placeAnswer, rulesOf, upTo } from './question.js';
import { type Random, redrawUntil } from './random.js';
import { allTurns, cellKey, edgeOf, growShape, mirrorShape, settle, turnKey, turnShape } from './shapes.js';

const WRONG_OPTIONS = 5;
const MOST_EXTRA_SQUARES = 3;
/** Other shapes tried for the wrong options before the pieces are drawn again. */
const SHAPE_TRIES = 150;

interface PiecesChoice extends Choice {
  /** How many squares each piece has before any are added. */
  sizes?: readonly number[];
}

const PIECES: readonly PiecesChoice[] = [
  { rules: ['two-pieces'], cost: 1, sizes: [4, 4] },
  { rules: ['three-pieces'], cost: 3, sizes: [4, 4, 4] },
  { rules: ['four-pieces'], cost: 5, sizes: [3, 3, 3, 3] }
];
/** At least one piece has to be turned to fit. */
const TURNED: PiecesChoice = { rules: ['turned'], cost: 2 };

/** How far each square is from the first one, by their numbers. The squares are in reading order. */
const offsetsOf = (piece: readonly Cell[]) => piece.map(cell => cellKey(cell) - cellKey(piece[0]!));

/** Whether the pieces fill the shape exactly, turned as needed but never flipped. Each piece is a list of the ways it can lie. */
const fills = (shape: readonly Cell[], pieces: readonly (readonly Cell[][])[]) => cover(shape.map(cellKey), pieces.map(ways => ways.map(offsetsOf)));

/** Tries every piece at the first empty square. The squares and the pieces are both in reading order, so the piece's first square goes there. */
function cover(empty: readonly number[], pieces: readonly (readonly number[][])[]): boolean {
  const [first] = empty;
  if (first === undefined) return true;
  return pieces.some((ways, i) =>
    ways.some(offsets => {
      const spots = offsets.map(offset => first + offset);
      return spots.every(spot => empty.includes(spot)) && cover(empty.filter(square => !spots.includes(square)), pieces.toSpliced(i, 1));
    })
  );
}

/** Joins the pieces as they are, each against the ones before it, or gives null when a piece doesn't fit where it was put. */
function join(random: Random, pieces: readonly Cell[][]): Cell[] | null {
  let shape: Cell[] = [...pieces[0]!];
  for (const piece of pieces.slice(1)) {
    const [on, by] = [random.pick(edgeOf(shape)), random.pick(piece)];
    const moved = piece.map(({ x, y }) => ({ x: x - by.x + on.x, y: y - by.y + on.y }));
    const taken = new Set(shape.map(cellKey));
    if (moved.some(cell => taken.has(cellKey(cell)))) return null;
    shape = [...shape, ...moved];
  }
  return settle(shape);
}

const turnRandomly = (random: Random, piece: readonly Cell[]) => turnShape(piece, random.int(0, 3));

export function drawShapeAssembly(random: Random, level: number): Draft<'shape-assembly'> {
  const plan = random.pick(choicesCosting(level, [PIECES, [NOTHING, TURNED], upTo(MOST_EXTRA_SQUARES, 'extra-square')]));
  const [{ sizes }, turning, extra] = plan as [Required<PiecesChoice>, PiecesChoice, PiecesChoice];
  const { pieces, right, wrong } = redrawUntil(random, 'pieces that make one of the shapes', () => {
    const grown = [...sizes];
    for (let i = 0; i < extra.cost; i++) grown[random.int(0, grown.length - 1)]! += 1;
    const drawn = grown.map(size => growShape(random, size));
    const made = join(random, drawn);
    if (!made) return null;
    const shown = turning === TURNED ? drawn.map(piece => turnRandomly(random, piece)) : drawn;
    if (turning === TURNED && fills(made, shown.map(piece => [piece]))) return null;
    const turns = drawn.map(allTurns);
    const others = new Map<string, Cell[]>();
    for (let tries = 0; tries < SHAPE_TRIES && others.size < WRONG_OPTIONS; tries++) {
      // Another shape joined the same way, from the same pieces with one flipped or replaced.
      const changed = random.int(0, drawn.length - 1);
      const swap = random.pick([mirrorShape(drawn[changed]!), growShape(random, grown[changed]!)]);
      const shape = join(random, drawn.map((piece, i) => turnRandomly(random, i === changed ? swap : piece)));
      if (shape && !fills(shape, turns)) others.set(turnKey(shape), shape);
    }
    return others.size === WRONG_OPTIONS ? { pieces: shown, right: made, wrong: [...others.values()] } : null;
  });
  return { prompt: { pieces }, ...placeAnswer(random, right, wrong), rules: rulesOf(plan) };
}
