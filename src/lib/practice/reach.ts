import type { ShownQuestion } from '#lib/server/practice/practice.js';
import type { Cell } from '#lib/server/questions/question.js';

/** Half the diagonal of the box around the squares, so that the shape fits however it is turned. */
function halfDiagonal(cells: readonly Cell[]): number {
  const span = (values: number[]) => Math.max(...values) - Math.min(...values) + 1;
  return Math.hypot(span(cells.map(({ x }) => x)), span(cells.map(({ y }) => y))) / 2;
}

/** How far the pictures of a mental rotation question reach from their middle: enough for the largest shape in it. */
export function reachOf({ prompt, options }: Extract<ShownQuestion, { type: 'mental-rotation' }>): number {
  return Math.max(...[prompt, ...options].map(({ cells }) => halfDiagonal(cells)));
}
