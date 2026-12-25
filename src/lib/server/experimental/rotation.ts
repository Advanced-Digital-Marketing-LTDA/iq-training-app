import type { Logger } from 'pino';

export const EXERCISES = ['n-back', 'relational'] as const;
export type Exercise = (typeof EXERCISES)[number];

/** How long one exercise runs before the other takes over. */
const BLOCK_DAYS = 14;
const DAY = 24 * 60 * 60 * 1000;

/** The exercise whose turn it is. Blocks count from the first check, so long ago, and every second user by `place` begins with the other exercise. */
export function exerciseOn(logger: Logger, msSinceFirstCheck: number, place: number): Exercise {
  if (!(msSinceFirstCheck >= 0) || !Number.isInteger(place) || place < 1) {
    const err = new RangeError(`No exercise ${msSinceFirstCheck} ms after the first check for place ${place}`);
    logger.error({ msSinceFirstCheck, place, err }, 'Exercise could not be chosen');
    throw err;
  }
  const block = Math.floor(msSinceFirstCheck / (BLOCK_DAYS * DAY));
  return EXERCISES[(block + place - 1) % EXERCISES.length]!;
}
