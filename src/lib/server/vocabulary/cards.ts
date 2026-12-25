import type { Logger } from 'pino';
import type { Random } from '../questions/random.js';
import { WORDS, wordNamed } from './words.js';

/** What a card asks for: the meaning of a word, or the word for a meaning. */
export const DIRECTIONS = ['meaning', 'word'] as const;
export type Direction = (typeof DIRECTIONS)[number];

export const OPTION_COUNT = 4;
/** The choice after the options: "I don't know". */
export const DONT_KNOW = OPTION_COUNT;

/** What the next card of a word asks for, after this many answers. */
export const directionAfter = (answers: number): Direction => DIRECTIONS[answers % DIRECTIONS.length]!;

/** The word and three others of the same part of speech with other meanings, shuffled. */
export function drawOptions(random: Random, logger: Logger, word: string): string[] {
  const { part, near } = wordNamed(logger, word);
  const others = WORDS.filter(other => other.part === part && other.word !== word && !near.includes(other.word)).map(other => other.word);
  return random.shuffle([word, ...random.shuffle(others).slice(0, OPTION_COUNT - 1)]);
}
