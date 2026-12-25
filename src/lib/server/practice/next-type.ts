import type { PRACTICE_TYPES } from '../questions/index.js';

export type PracticeType = (typeof PRACTICE_TYPES)[number];

const AREAS = {
  patterns: ['grid-puzzle'],
  numbers: ['number-series', 'number-grid'],
  spatial: ['mental-rotation', 'paper-folding'],
  logic: ['syllogism', 'ordering']
} as const satisfies Record<string, readonly PracticeType[]>;

export type AreaName = keyof typeof AREAS;
const AREA_NAMES = Object.keys(AREAS) as AreaName[];

/** How many of the latest types the choice looks back on: enough to hold the last two questions of every area. */
export const RECENT = 2 * AREA_NAMES.length;

const typesOf = (area: AreaName): readonly PracticeType[] => AREAS[area];

export function areaOf(type: PracticeType): AreaName {
  const area = AREA_NAMES.find(name => typesOf(name).includes(type));
  if (!area) throw new Error(`No practice area for "${type}"`);
  return area;
}

/**
 * The type to practice next. Every four questions cover the four areas in a random order, and the types of an area take turns.
 * `recent` lists the latest types, newest first, and `done` counts all questions so far.
 */
export function nextType(recent: readonly PracticeType[], done: number, pick: <T>(items: readonly T[]) => T): PracticeType {
  const covered = new Set(recent.slice(0, done % AREA_NAMES.length).map(areaOf));
  const area = pick(AREA_NAMES.filter(name => !covered.has(name)));
  const last = recent.find(type => areaOf(type) === area);
  const types = typesOf(area);
  return types.length === 1 ? types[0]! : pick(types.filter(type => type !== last));
}
