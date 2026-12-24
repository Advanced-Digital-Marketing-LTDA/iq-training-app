import type { Cell } from './question.js';
import { type Random, redrawUntil } from './random.js';

/** A number for the square, different for each while x stays between -50 and 49. Shapes here are far smaller. */
export const cellKey = ({ x, y }: Cell): number => 100 * y + x;

const SIDES: readonly Cell[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

/** From left to right, then down. */
export const inReadingOrder = (cells: readonly Cell[]): Cell[] => cells.toSorted((a, b) => a.y - b.y || a.x - b.x);

/** The shape moved into the corner at 0,0, with its squares in reading order, so that equal shapes are equal lists. */
export function settle(cells: readonly Cell[]): Cell[] {
  const left = Math.min(...cells.map(({ x }) => x));
  const top = Math.min(...cells.map(({ y }) => y));
  return inReadingOrder(cells.map(({ x, y }) => ({ x: x - left, y: y - top })));
}

/** The shape turned clockwise by quarters of a circle. */
export function turnShape(cells: readonly Cell[], quarters: number): Cell[] {
  let turned = cells;
  for (let i = 0; i < quarters; i++) turned = turned.map(({ x, y }) => ({ x: -y, y: x }));
  return settle(turned);
}

export const mirrorShape = (cells: readonly Cell[]): Cell[] => settle(cells.map(({ x, y }) => ({ x: -x, y })));

export const shapeKey = (cells: readonly Cell[]): string => settle(cells).map(cellKey).join(' ');

/** The shape in all four directions. */
export const allTurns = (cells: readonly Cell[]): Cell[][] => [0, 1, 2, 3].map(quarters => turnShape(cells, quarters));

/** The name that comes first, the same in every language. */
export const firstOf = (names: readonly string[]): string => names.reduce((first, name) => (name < first ? name : first));

/** One name for a shape and all its turns, so two shapes have the same name only when one is the other turned. */
export const turnKey = (cells: readonly Cell[]): string => firstOf(allTurns(cells).map(shapeKey));

/** The empty squares that touch the shape along a side. */
export function edgeOf(cells: readonly Cell[]): Cell[] {
  const taken = new Set(cells.map(cellKey));
  const edge: Cell[] = [];
  for (const { x, y } of cells) {
    for (const side of SIDES) {
      const cell = { x: x + side.x, y: y + side.y };
      if (taken.has(cellKey(cell))) continue;
      taken.add(cellKey(cell));
      edge.push(cell);
    }
  }
  return edge;
}

/** Whether every square can be reached from the first one, side by side. */
export function isConnected(cells: readonly Cell[]): boolean {
  let reached = cells.slice(0, 1);
  for (;;) {
    const edge = new Set(edgeOf(reached).map(cellKey));
    const more = cells.filter(cell => edge.has(cellKey(cell)));
    if (more.length === 0) return reached.length === cells.length;
    reached = [...reached, ...more];
  }
}

/** A connected shape grown one square at a time. */
export function growShape(random: Random, squares: number): Cell[] {
  const cells: Cell[] = [{ x: 0, y: 0 }];
  while (cells.length < squares) cells.push(random.pick(edgeOf(cells)));
  return settle(cells);
}

/** Whether the shape looks different in every direction and in the mirror. */
export function isLopsided(cells: readonly Cell[]): boolean {
  return new Set([...allTurns(cells), ...allTurns(mirrorShape(cells))].map(shapeKey)).size === 8;
}

export const growLopsided = (random: Random, squares: number): Cell[] =>
  redrawUntil(random, 'a lopsided shape', () => {
    const cells = growShape(random, squares);
    return isLopsided(cells) ? cells : null;
  });
