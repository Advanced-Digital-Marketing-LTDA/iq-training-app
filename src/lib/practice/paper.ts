import type { Fold } from '#lib/server/questions/question.js';

/** A point on the sheet, where every cell is one wide. The middle of the cell at 0,0 is at 0.5,0.5. */
export interface Point {
  x: number;
  y: number;
}

export interface FoldStep {
  /** The paper as it lies after the fold. */
  paper: Point[];
  /** The part that was folded, where it now lies on the paper. */
  flap: Point[];
  /** Where that part was before. */
  gone: Point[];
}

interface Line {
  /** How far a point is past the line; less than 0 on the side that stays. */
  past(point: Point): number;
  /** The point on the other side of the line. */
  mirror(point: Point): Point;
}

function lineOf({ line, at, over }: Fold): Line {
  const sign = over === 'more' ? 1 : -1;
  // Folds are placed by the middles of cells, which lie half a cell further along each direction.
  const place = { x: at + 0.5, y: at + 0.5, 'x+y': at + 1, 'x-y': at }[line];
  switch (line) {
    case 'x':
      return { past: ({ x }) => sign * (x - place), mirror: ({ x, y }) => ({ x: 2 * place - x, y }) };
    case 'y':
      return { past: ({ y }) => sign * (y - place), mirror: ({ x, y }) => ({ x, y: 2 * place - y }) };
    case 'x+y':
      return { past: ({ x, y }) => sign * (x + y - place), mirror: ({ x, y }) => ({ x: place - y, y: place - x }) };
    case 'x-y':
      return { past: ({ x, y }) => sign * (x - y - place), mirror: ({ x, y }) => ({ x: y + place, y: x - place }) };
  }
}

/** The part of a shape without dents that is not past the line. */
function cut(shape: readonly Point[], past: (point: Point) => number): Point[] {
  return shape.flatMap((from, i) => {
    const to = shape[(i + 1) % shape.length]!;
    const [a, b] = [past(from), past(to)];
    const kept = a <= 0 ? [from] : [];
    if (a * b >= 0) return kept;
    const share = a / (a - b);
    return [...kept, { x: from.x + share * (to.x - from.x), y: from.y + share * (to.y - from.y) }];
  });
}

/** What a square sheet looks like after each of the folds. A fold always lands on paper, so what stays is the whole outline. */
export function foldSteps(size: number, folds: readonly Fold[]): FoldStep[] {
  let paper: Point[] = [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }, { x: 0, y: size }];
  return folds.map(fold => {
    const { past, mirror } = lineOf(fold);
    const gone = cut(paper, point => -past(point));
    paper = cut(paper, past);
    return { paper, flap: gone.map(mirror), gone };
  });
}
