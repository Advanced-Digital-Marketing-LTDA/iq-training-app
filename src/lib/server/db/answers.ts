import { type Column, eq, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Transaction } from './client.js';
import { users } from './schema.js';

/** Makes the requests of one user wait for each other until the transaction ends, so two at once get the same question. */
export async function lockUser(db: Transaction, logger: Logger, userId: string): Promise<void> {
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
  if (user) return;
  const err = new Error(`No user ${userId} to ask a question`);
  logger.error({ userId, err }, 'Question asked for an unknown user');
  throw err;
}

/** When an answer given now was given, and the time taken, which counts from when the question was last shown. */
export const timeNow = (shownAt: Column) => ({
  answeredAt: sql`clock_timestamp()`,
  timeTakenMs: sql`round(extract(epoch from clock_timestamp() - ${shownAt}) * 1000)`
});

/** What to store for a choice made now. */
export const answerNow = (shownAt: Column, choice: number, isRight: boolean) => ({ choice, isRight, ...timeNow(shownAt) });
