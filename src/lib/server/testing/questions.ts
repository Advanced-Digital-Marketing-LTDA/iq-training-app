import { expect } from 'vitest';
import * as questions from '../questions/index.js';
import { captureLogs } from './log-capture.js';

/** Leaves out the debug line for each question, since these tests draw thousands. */
const { logger } = captureLogs('web', { LOG_LEVEL: 'warn' });

export const practiceQuestion = (type: string, level: number, seed: number) => questions.practiceQuestion(logger, type, level, seed);
export const checkQuestion = (type: string, level: number, seed: number) => questions.checkQuestion(logger, type, level, seed);

export const levels = Array.from({ length: questions.MAX_LEVEL - questions.MIN_LEVEL + 1 }, (_, i) => questions.MIN_LEVEL + i);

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
  const hits = new Map(Object.keys(scores).map(name => [name, 0]));
  for (let seed = 0; seed < SAMPLE; seed++) {
    const { prompt, options, answer } = draw(type, level, seed);
    for (const [name, score] of Object.entries(scores)) {
      const values = (options as unknown[]).map(option => score(option as never, options as never, prompt as never));
      const best = Math.max(...values);
      if (values[answer] === best) hits.set(name, hits.get(name)! + 1 / values.filter(value => value === best).length);
    }
  }
  for (const [name, right] of hits) expect(right / SAMPLE, `${type} level ${level}: ${name}`).toBeLessThan(most);
}
