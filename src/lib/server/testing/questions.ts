import * as fc from 'fast-check';
import { expect } from 'vitest';
import * as questions from '../questions/index.js';
import { captureLogs } from './log-capture.js';

/** Leaves out the debug line for each question, since these tests draw thousands. */
const { logger } = captureLogs('web', { LOG_LEVEL: 'warn' });

export const practiceQuestion = (type: string, level: number, seed: number) => questions.practiceQuestion(logger, type, level, seed);
export const checkQuestion = (type: string, level: number, seed: number) => questions.checkQuestion(logger, type, level, seed);

export const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);
export const levels = range(questions.MIN_LEVEL, questions.MAX_LEVEL);
/** How many questions of a level a test draws when it goes through them all. */
export const SEEDS = 60;

export const anySeed = fc.integer({ min: 0, max: 2 ** 32 - 1 });

/** Checks questions of any level and seed. A failure names the simplest level and seed that fast-check finds for it. */
export const forAnyQuestion = (check: (level: number, seed: number) => void, numRuns = 500) =>
  fc.assert(
    fc.property(fc.constantFrom(...levels), anySeed, (level, seed) => {
      check(level, seed);
    }),
    { numRuns }
  );

type Drawn<T extends questions.QuestionType> = Extract<questions.Question, { type: T }>;

/** The question of this type, from practice or the checks. */
export function draw<T extends questions.QuestionType>(type: T, level: number, seed: number): Drawn<T> {
  const practiceTypes: readonly questions.QuestionType[] = questions.PRACTICE_TYPES;
  const ask = practiceTypes.includes(type) ? practiceQuestion : checkQuestion;
  const question = ask(type, level, seed);
  if (question.type !== type) throw new Error(`Got a ${question.type} question`);
  return question as Drawn<T>;
}

type Score<T extends questions.QuestionType> = (option: Drawn<T>['options'][number], options: Drawn<T>['options'], prompt: Drawn<T>['prompt']) => number;

/** Passes when picking the best option by a shortcut is right less than `most` of the time. A tie is split evenly. */
export function cannotBeGuessed<T extends questions.QuestionType>(type: T, level: number, scores: Record<string, Score<T>>, most: number) {
  const SAMPLE = 200;
  if (Object.keys(scores).length === 0) throw new Error(`No shortcuts to try on ${type} level ${level}`);
  const hits = new Map(Object.keys(scores).map(name => [name, 0]));
  for (let seed = 0; seed < SAMPLE; seed++) {
    const { prompt, options, answer } = draw(type, level, seed);
    for (const [name, score] of Object.entries(scores)) {
      const values = (options as unknown[]).map(option => score(option as never, options as never, prompt as never));
      // A score that is not a number never equals the best one, so the shortcut would seem to fail every time.
      if (!values.every(Number.isFinite)) throw new Error(`${type} level ${level}: ${name} gave ${values.join()}`);
      const best = Math.max(...values);
      if (values[answer] === best) hits.set(name, hits.get(name)! + 1 / values.filter(value => value === best).length);
    }
  }
  for (const [name, right] of hits) expect(right / SAMPLE, `${type} level ${level}: ${name}`).toBeLessThan(most);
}
