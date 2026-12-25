import type { Cell } from '#lib/server/questions/question.js';
import type { Shown } from '#lib/server/questions/shown.js';

/** Half the diagonal of the box around the squares, so that the shape fits however it is turned. */
function halfDiagonal(cells: readonly Cell[]): number {
  const span = (values: number[]) => Math.max(...values) - Math.min(...values) + 1;
  return Math.hypot(span(cells.map(({ x }) => x)), span(cells.map(({ y }) => y))) / 2;
}

type ShapeQuestion = Extract<Shown, { type: 'mental-rotation' | 'shape-assembly' }>;

const shapesOf = (question: ShapeQuestion): Cell[][] =>
  question.type === 'mental-rotation' ? [question.prompt, ...question.options].map(({ cells }) => cells) : [...question.prompt.pieces, ...question.options];

/** How far the pictures of a question about shapes reach from their middle: enough for the largest shape in it, so that all have one scale. */
export const reachOf = (question: ShapeQuestion): number => Math.max(...shapesOf(question).map(halfDiagonal));
