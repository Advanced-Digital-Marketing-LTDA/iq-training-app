import type { Logger } from 'pino';
import { AREA_NAMES, AREAS } from '../questions/areas.js';
import { checkQuestion, type CheckType, MAX_LEVEL, MAX_SEED, MIN_LEVEL } from '../questions/index.js';
import { type Random, redrawUntil } from '../questions/random.js';
import { isFirstOrLast, type TakenCheck } from './schedule.js';

export interface PlannedQuestion {
  type: CheckType;
  level: number;
}

export interface DrawnQuestion extends PlannedQuestion {
  seed: number;
  optionCount: number;
}

/** How many questions of each kind an area gets. */
const LONG = { usual: 8, sealed: 7 };
/** The first check and the last one say the most about a gain, so extra questions help most there. */
const FIRST_OR_LAST = { usual: 13, sealed: 12 };
const WEEKLY = { usual: 5, sealed: 0 };

/** The levels reach this far to both sides of their middle. Questions further off say little, because nearly everyone gets them right or wrong. */
const REACH = 1;
/** The middle lies this far below what the user can do. With lucky guesses, somewhat easier questions say the most. */
const EASIER = 0.5;

export const isSealed = (type: CheckType): boolean => AREA_NAMES.some(area => AREAS[area].sealed === type);

function countsOf(check: TakenCheck): typeof WEEKLY {
  if (!check.isLong) return WEEKLY;
  return isFirstOrLast(check) ? FIRST_OR_LAST : LONG;
}

export const questionCount = (check: TakenCheck): number => {
  const { usual, sealed } = countsOf(check);
  return AREA_NAMES.length * (usual + sealed);
};

/** Levels at even distances around a point just below what the user can do, or over all levels when that is not known. */
function levelsAround(ability: number | null, count: number): number[] {
  const lowest = ability === null ? MIN_LEVEL : Math.min(Math.max(ability - EASIER - REACH, MIN_LEVEL), MAX_LEVEL - 2 * REACH);
  const width = ability === null ? MAX_LEVEL - MIN_LEVEL : 2 * REACH;
  return Array.from({ length: count }, (_, i) => Math.round(lowest + (width * i) / (count - 1)));
}

/**
 * The types and levels of all the questions of a check, set before the first is shown. If the levels followed the answers, a harder question would tell the user
 * that the one before it was right.
 */
export function planCheck(random: Random, check: TakenCheck, ability: number | null): PlannedQuestion[] {
  const counts = countsOf(check);
  const areas = AREA_NAMES.map(area => {
    const { usual, sealed } = AREAS[area];
    const ask = (type: CheckType, count: number) => levelsAround(ability, count).map(level => ({ type, level }));
    return random.shuffle([...ask(usual, counts.usual), ...ask(sealed, counts.sealed)]);
  });
  return areas[0]!.flatMap((_, i) => random.shuffle(areas.map(questions => questions[i]!)));
}

/** Draws the questions of a plan. None comes twice in a check, because the score counts every answer as new. */
export function drawQuestions(logger: Logger, random: Random, plan: readonly PlannedQuestion[]): DrawnQuestion[] {
  const asked = new Set<string>();
  return plan.map(({ type, level }) =>
    redrawUntil(random, `a ${type} of level ${level} that the check does not have yet`, () => {
      const seed = random.int(0, MAX_SEED);
      const { prompt, options } = checkQuestion(logger, type, level, seed);
      const key = JSON.stringify([type, prompt]);
      if (asked.has(key)) return null;
      asked.add(key);
      return { type, level, seed, optionCount: options.length };
    })
  );
}
