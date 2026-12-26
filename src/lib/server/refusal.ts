import type { Logger } from 'pino';
import { httpError } from './http-error.js';

const ANSWERS = {
  'not-found': [404, 'There is no such question'],
  'not-answered': [409, 'Answer this question first'],
  'already-answered': [409, 'You already answered this question'],
  'no-such-option': [400, 'That is not one of the answers'],
  'not-due': [409, 'There is no check to start now'],
  'no-lesson': [404, 'There is no such lesson'],
  'no-round': [404, 'There is no such round'],
  'not-finished': [409, 'Finish this round first'],
  'already-finished': [409, 'You already finished this round'],
  'round-replaced': [409, 'This round was started again in another tab'],
  'broken-round': [400, 'This round did not arrive whole'],
  'no-result': [404, 'There is no such result'],
  'no-first-check': [409, 'Take your first check before you train']
} as const satisfies Record<string, readonly [status: number, message: string]>;

export type RefusalReason = keyof typeof ANSWERS;

/** A request that practice, a check, a session, a lesson, a word, an exercise or an outside test does not allow. */
export class Refusal extends Error {
  constructor(
    readonly reason: RefusalReason,
    feature: string
  ) {
    super(`${feature} request refused: ${reason}`);
  }
}

/** Logs the refusal, and throws it. */
export function refuse(logger: Logger, feature: 'Practice' | 'Check' | 'Session' | 'Lesson' | 'Word' | 'Exercise' | 'Outside test', reason: RefusalReason, context: Record<string, unknown>): never {
  const err = new Refusal(reason, feature);
  logger.warn({ ...context, reason, err }, `${feature} request refused`);
  throw err;
}

/** Turns a refusal, which is logged already, into the error page for it. Any other failure goes on as it is. */
export function answerRefusal(locals: App.Locals, err: unknown): never {
  if (!(err instanceof Refusal)) throw err;
  const [status, message] = ANSWERS[err.reason];
  httpError(locals, status, message);
}

/** The whole number in a text from an address or a form, or NaN, which no question has. */
export const wholeNumber = (text: unknown): number => (typeof text === 'string' && /^\d+$/.test(text) ? Number(text) : Number.NaN);

/** The question and choice that an answer form sends, or null when no choice was made. */
export async function readAnswer(request: Request, logger: Logger): Promise<{ id: number; choice: number } | null> {
  const fields = await request.formData();
  const id = wholeNumber(fields.get('question'));
  const choice = fields.get('choice');
  if (choice !== null || Number.isNaN(id)) return { id, choice: wholeNumber(choice) };
  logger.warn({ questionId: id }, 'Answer sent without a choice');
  return null;
}
