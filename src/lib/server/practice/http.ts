import { httpError } from '../http-error.js';
import { PracticeRefusal, type RefusalReason } from './practice.js';

const ANSWERS: Record<RefusalReason, readonly [status: number, message: string]> = {
  'not-found': [404, 'There is no such question'],
  'not-answered': [409, 'Answer this question first'],
  'already-answered': [409, 'You already answered this question'],
  'no-such-option': [400, 'That is not one of the answers']
};

/** Turns a refusal, which practice has logged, into the error page for it. Any other failure goes on as it is. */
export function answerRefusal(locals: App.Locals, err: unknown): never {
  if (err instanceof PracticeRefusal) httpError(locals, ...ANSWERS[err.reason]);
  throw err;
}

/** The whole number in a text from an address or a form, or NaN, which practice refuses. */
export const wholeNumber = (text: unknown): number => (typeof text === 'string' && /^\d+$/.test(text) ? Number(text) : Number.NaN);
