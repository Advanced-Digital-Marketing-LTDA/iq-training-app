import type { Logger } from 'pino';
import type { Generator, QuestionOf, QuestionType } from './question.js';
import { createRandom } from './random.js';

/** Runs a generator with draws fixed by the type, level and seed, and logs the outcome. */
export function makeQuestion<T extends QuestionType>(logger: Logger, type: T, level: number, seed: number, generate: Generator<T>): QuestionOf<T> {
  const asked = { type, questionLevel: level, seed };
  try {
    const draft = generate(createRandom(`${type}:${level}:${seed}`), level);
    logger.debug(asked, 'Question drawn');
    return { type, level, seed, ...draft };
  } catch (err) {
    logger.error({ ...asked, err }, 'Question could not be drawn');
    throw err;
  }
}
