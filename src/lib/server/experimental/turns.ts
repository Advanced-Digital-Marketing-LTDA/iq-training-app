import { asc, eq, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Transaction } from '../db/client.js';
import { checks, experimentalOrders } from '../db/schema.js';
import { type Exercise, exerciseOn } from './rotation.js';

/** The exercise for a session that starts now. The user must have a check and be locked. The first call gives them their place in the order. */
export async function takeTurn(tx: Transaction, logger: Logger, userId: string): Promise<Exercise> {
  const [first] = await tx.select({ age: sql<number>`extract(epoch from now() - ${checks.startedAt})::float8 * 1000` }).from(checks).where(eq(checks.userId, userId)).orderBy(asc(checks.week)).limit(1);
  // Looked up before it is inserted, since a refused insert would use up a place.
  const [known] = await tx.select().from(experimentalOrders).where(eq(experimentalOrders.userId, userId));
  const [order] = known ? [known] : await tx.insert(experimentalOrders).values({ userId }).returning();
  const exercise = exerciseOn(logger, first!.age, order!.place);
  logger.debug({ userId, place: order!.place, exercise }, 'Exercise chosen');
  return exercise;
}
