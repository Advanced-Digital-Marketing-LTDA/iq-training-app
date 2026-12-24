import type { Random } from './random.js';

/** Swaps the rows and columns of a three-by-three grid listed row by row. The last cell stays last. */
export function flip<T>(cells: readonly T[]): T[] {
  return [0, 3, 6, 1, 4, 7, 2, 5, 8].map(i => cells[i]!);
}

export function rowsOf<T>(cells: readonly T[]): T[][] {
  return [0, 3, 6].map(start => cells.slice(start, start + 3));
}

/** Turns a grid whose rule runs along the rows into one where it runs down the columns, half the time. */
export function eitherDirection<T>(random: Random, cells: readonly T[]): T[] {
  return random.pick([[...cells], flip(cells)]);
}
