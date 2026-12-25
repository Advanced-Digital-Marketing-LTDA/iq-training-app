import type { AreaMinutes } from '../planner/time.js';
import { AREA_NAMES, type AreaName, AREAS } from '../questions/areas.js';
import type { PracticeType } from '../questions/index.js';

export type { PracticeType };

/** What a user has practiced of one type. */
export interface Practiced {
  spentMs: number;
  /** The latest question. */
  lastId: number;
}

/** The items for which the value is lowest. */
function lowestBy<T>(items: readonly T[], valueOf: (item: T) => number): T[] {
  const lowest = Math.min(...items.map(valueOf));
  return items.filter(item => valueOf(item) === lowest);
}

/**
 * The type to practice next: from the area that is furthest behind its planned share of the time, and there the type that was not practiced for longest.
 * While nothing sets them apart, for example at the start, `pick` chooses.
 */
export function nextType(practiced: ReadonlyMap<PracticeType, Practiced>, minutes: AreaMinutes, pick: <T>(items: readonly T[]) => T): PracticeType {
  const typesOf = (area: AreaName): readonly PracticeType[] => AREAS[area].practice;
  const spentOn = (area: AreaName) => typesOf(area).reduce((sum, type) => sum + (practiced.get(type)?.spentMs ?? 0), 0);
  const area = pick(lowestBy(AREA_NAMES, name => spentOn(name) / minutes[name]));
  return pick(lowestBy(typesOf(area), type => practiced.get(type)?.lastId ?? 0));
}
