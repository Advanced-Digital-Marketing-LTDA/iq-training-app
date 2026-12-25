import { AREA_NAMES, AREAS } from '../questions/areas.js';
import { type CheckType, MAX_LEVEL, MAX_SEED, MIN_LEVEL } from '../questions/index.js';
import type { Random } from '../questions/random.js';

export interface PlannedQuestion {
  type: CheckType;
  level: number;
  seed: number;
}

/** How many questions of each kind an area gets. */
const LONG = { usual: 8, sealed: 7 };
const WEEKLY = { usual: 5, sealed: 0 };

/** The levels reach this far to both sides of what the user can do. */
const REACH = 2;

export const isSealed = (type: CheckType): boolean => AREA_NAMES.some(area => AREAS[area].sealed === type);

export const questionCount = (isLong: boolean): number => {
  const { usual, sealed } = isLong ? LONG : WEEKLY;
  return AREA_NAMES.length * (usual + sealed);
};

/** Levels at even distances around what the user can do, or over all levels when that is not known. */
function levelsAround(ability: number | null, count: number): number[] {
  const lowest = ability === null ? MIN_LEVEL : Math.min(Math.max(ability - REACH, MIN_LEVEL), MAX_LEVEL - 2 * REACH);
  const width = ability === null ? MAX_LEVEL - MIN_LEVEL : 2 * REACH;
  return Array.from({ length: count }, (_, i) => Math.round(lowest + (width * i) / (count - 1)));
}

/**
 * All the questions of a check, set before the first is shown. If the levels followed the answers, a harder question would tell the user
 * that the one before it was right.
 */
export function planCheck(random: Random, isLong: boolean, ability: number | null): PlannedQuestion[] {
  const counts = isLong ? LONG : WEEKLY;
  const areas = AREA_NAMES.map(area => {
    const { usual, sealed } = AREAS[area];
    const ask = (type: CheckType, count: number) => levelsAround(ability, count).map(level => ({ type, level, seed: random.int(0, MAX_SEED) }));
    return random.shuffle([...ask(usual, counts.usual), ...ask(sealed, counts.sealed)]);
  });
  return areas[0]!.flatMap((_, i) => random.shuffle(areas.map(questions => questions[i]!)));
}
