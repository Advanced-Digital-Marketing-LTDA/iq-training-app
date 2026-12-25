import type { Logger } from 'pino';
import type { QuestionType } from './question.js';

/** The type of a stored question. The column takes any text, so it is checked here. `kind` begins the log line, for example "Practice". */
export function storedType<T extends QuestionType>(logger: Logger, kind: string, types: readonly T[], userId: string, { id, type }: { id: number; type: string }): T {
  const known = types.find(name => name === type);
  if (known) return known;
  const err = new Error(`${kind} question ${id} has the unknown type "${type}"`);
  logger.error({ userId, questionId: id, type, err }, `${kind} question has an unknown type`);
  throw err;
}
