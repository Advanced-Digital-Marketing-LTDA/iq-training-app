import type { CheckAnswer } from '../checks/score.js';
import type { Random } from '../questions/random.js';

const OPTIONS = 5;
const MILLION = 1_000_000;

/** What a simulated user answers to questions of these levels. They know an answer with the chance that the score assumes, and guess the others. */
export function answersOf(random: Random, ability: number, levels: readonly number[]): CheckAnswer[] {
  return levels.map(level => {
    const isKnown = random.int(1, MILLION) <= MILLION / (1 + Math.exp(level - ability));
    return { level, isSealed: false, options: OPTIONS, isRight: isKnown || random.int(1, OPTIONS) === 1 };
  });
}
