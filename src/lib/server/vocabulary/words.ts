import type { Logger } from 'pino';
import words from './words.json' with { type: 'json' };

export interface Word {
  word: string;
  part: 'adjective' | 'noun' | 'verb';
  meaning: string;
  example: string | null;
  /** Words with a meaning too close to this one to stand next to it as a wrong answer. */
  near: readonly string[];
}

/** The words in the order they are taught. Their source and license are in `docs/VOCABULARY.md`. */
export const WORDS = words as readonly Word[];
const BY_NAME = new Map(WORDS.map(entry => [entry.word, entry]));

/** The entry of a stored word. The column takes any text, so it is checked here. */
export function wordNamed(logger: Logger, word: string): Word {
  const entry = BY_NAME.get(word);
  if (entry) return entry;
  const err = new Error(`No word "${word}" in the vocabulary`);
  logger.error({ word, err }, 'Word is not in the vocabulary');
  throw err;
}
