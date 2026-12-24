import { MAX_LEVEL, MIN_LEVEL } from '../questions/index.js';

/** Steps are finer than levels, so one wrong answer costs one level and not four. */
const STEPS_PER_LEVEL = 4;
const UP = 1;
/** Four times the way up, which holds steady at four right answers out of five. */
const DOWN = 4;

export const LAST_STEP = (MAX_LEVEL - MIN_LEVEL + 1) * STEPS_PER_LEVEL - 1;
/** Where every question type starts: the bottom of level 5. */
export const FIRST_STEP = 16;

function checkStep(step: number): void {
  if (!Number.isInteger(step) || step < 0 || step > LAST_STEP) throw new RangeError(`Step ${step} is not a whole number from 0 to ${LAST_STEP}`);
}

export function levelAt(step: number): number {
  checkStep(step);
  return MIN_LEVEL + Math.floor(step / STEPS_PER_LEVEL);
}

/** The step of the next question of the same type. */
export function stepAfter(step: number, isRight: boolean): number {
  checkStep(step);
  return isRight ? Math.min(step + UP, LAST_STEP) : Math.max(step - DOWN, 0);
}
