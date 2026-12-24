import type { Random } from './random.js';

/** How many wrong numbers go beside a single right one. An answer has to be at least this big to leave room for them below it. */
export const WRONG_NUMBERS = 5;

/**
 * Wrong numbers to offer beside an answer, with a tempting mistake among them where one fits. None is negative.
 * The gaps between the numbers are drawn first and the answer's place among them second, so neither the order nor the spread
 * points to the answer.
 */
export function numbersNear(random: Random, answer: number, mistakes: readonly number[], count: number): number[] {
  if (!Number.isInteger(answer) || answer < count) throw new RangeError(`${answer} leaves no room for ${count} wrong numbers for ${random.key}`);
  const width = Math.min(answer, Math.max(count + 3, Math.ceil(answer / 3)));
  const offsets = random
    .shuffle(Array.from({ length: width + 1 }, (_, i) => i))
    .slice(0, count + 1)
    .sort((a, b) => a - b);
  const place = random.int(0, count);
  const wrong = offsets.map(offset => answer + offset - offsets[place]!).filter(number => number !== answer);
  for (const mistake of mistakes) {
    if (mistake < 0 || mistake === answer || wrong.includes(mistake)) continue;
    // Takes the place of a number on its own side, so the answer keeps its place.
    const side = wrong.filter(number => number < answer === mistake < answer);
    if (side.length > 0) wrong[wrong.indexOf(random.pick(side))] = mistake;
  }
  return wrong;
}
