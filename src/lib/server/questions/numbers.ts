import type { Random } from './random.js';

/** How many wrong numbers go beside a single right one. An answer has to be at least this big to leave room for them below it. */
export const WRONG_NUMBERS = 5;

/**
 * Wrong numbers to offer beside an answer: tempting mistakes where they fit, then numbers close to it. None is negative.
 * The answer's place by size is drawn first, so no place is a better guess than another.
 */
export function numbersNear(random: Random, answer: number, mistakes: readonly number[], count: number): number[] {
  if (!Number.isInteger(answer) || answer < count) throw new RangeError(`${answer} leaves no room for ${count} wrong numbers for ${random.key}`);
  const reach = Math.max(count + 2, Math.ceil(answer / 5));
  const distances = random.shuffle(Array.from({ length: reach }, (_, i) => i + 1));
  const lower = random.int(0, count);
  const side = (direction: 1 | -1, wanted: number) => {
    const tempting = mistakes.filter(mistake => mistake >= 0 && (mistake - answer) * direction > 0);
    const near = distances.map(distance => answer + distance * direction).filter(number => number >= 0);
    return [...new Set([...tempting, ...near])].slice(0, wanted);
  };
  return [...side(-1, lower), ...side(1, count - lower)];
}
