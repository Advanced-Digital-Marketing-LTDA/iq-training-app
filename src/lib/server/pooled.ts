import { asc, eq, isNotNull, ne } from 'drizzle-orm';
import type { Logger } from 'pino';
import { finishedChecks } from './checks/checks.js';
import { canEnd } from './checks/schedule.js';
import type { Database } from './db/client.js';
import { checks, experimentalOrders, outsideTests } from './db/schema.js';
import type { Finisher } from './experimental/comparison.js';
import type { TestedUser } from './outside-tests/match.js';

/** Everyone who has finished a check that the program can end with, with their checks up to the first of those. What comes later depends on how much they gained. */
export async function finishers(db: Database, logger: Logger): Promise<Finisher[]> {
  const rows = await db
    .select({ userId: checks.userId, week: checks.week, isLong: checks.isLong, finishedAt: checks.finishedAt, place: experimentalOrders.place })
    .from(checks)
    .innerJoin(experimentalOrders, eq(experimentalOrders.userId, checks.userId))
    .where(isNotNull(checks.finishedAt))
    .orderBy(asc(checks.week));
  const ends = [...Map.groupBy(rows.filter(canEnd), ({ userId }) => userId).values()].map(([first]) => first!);
  const found: Finisher[] = [];
  for (const { userId, week, place, finishedAt } of ends) {
    const taken = await finishedChecks(db, logger, userId);
    found.push({ place, finishedAt: finishedAt!, checks: taken.filter(check => check.week <= week) });
  }
  logger.debug({ users: found.length }, 'Users who finished the program looked up');
  return found;
}

/** Everyone who entered the result of a listed outside test, with their finished checks. */
export async function testedUsers(db: Database, logger: Logger): Promise<TestedUser[]> {
  const { userId, test, takenOn, score } = outsideTests;
  const rows = await db.select({ userId, test, takenOn, score }).from(outsideTests).where(ne(test, 'other'));
  const found: TestedUser[] = [];
  for (const [id, results] of Map.groupBy(rows, row => row.userId)) found.push({ results, checks: await finishedChecks(db, logger, id) });
  logger.debug({ users: found.length, results: rows.length }, 'Users with outside tests looked up');
  return found;
}
