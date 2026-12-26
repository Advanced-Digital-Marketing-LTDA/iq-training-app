import { asc, eq, isNotNull, ne } from 'drizzle-orm';
import type { Logger } from 'pino';
import { finishedChecks } from './checks/checks.js';
import { canEnd } from './checks/schedule.js';
import type { Database } from './db/client.js';
import { checks, experimentalOrders, outsideTests } from './db/schema.js';
import type { Finisher } from './experimental/comparison.js';
import type { TestedUser } from './outside-tests/match.js';

/** With fewer checks nothing is left to compare once the user's own straight line is taken out. */
const CHECKS_NEEDED = 3;

/** The users who trained and finished a check that the program can end with, with their checks up to the first of those. What comes later depends on how much they gained. */
export async function finishers(db: Database, logger: Logger): Promise<Finisher[]> {
  const rows = await db
    .select({ userId: checks.userId, week: checks.week, isLong: checks.isLong, startedAt: checks.startedAt, place: experimentalOrders.place })
    .from(checks)
    .leftJoin(experimentalOrders, eq(experimentalOrders.userId, checks.userId))
    .where(isNotNull(checks.finishedAt))
    .orderBy(asc(checks.week));
  const found: Finisher[] = [];
  for (const [userId, taken] of Map.groupBy(rows, row => row.userId)) {
    const end = taken.findIndex(canEnd);
    if (end < 0) continue;
    const { place, startedAt } = taken[0]!;
    if (place === null || end + 1 < CHECKS_NEEDED) {
      logger.debug({ userId, checks: end + 1, reason: place === null ? 'never trained' : 'too few checks' }, 'User left out of the comparison');
      continue;
    }
    found.push({ place, startedAt, checks: (await finishedChecks(db, logger, userId)).slice(0, end + 1) });
  }
  logger.debug({ users: found.length }, 'Users who finished the program looked up');
  return found;
}

/** Everyone who entered the result of a listed outside test, with their finished checks. */
export async function testedUsers(db: Database, logger: Logger): Promise<TestedUser[]> {
  const { userId, test, takenOn, score } = outsideTests;
  const rows = await db.select({ userId, test, takenOn, score }).from(outsideTests).where(ne(test, 'other')).orderBy(asc(takenOn), asc(test));
  const found: TestedUser[] = [];
  for (const [id, results] of Map.groupBy(rows, row => row.userId)) found.push({ results, checks: await finishedChecks(db, logger, id) });
  logger.debug({ users: found.length, results: rows.length }, 'Users with outside tests looked up');
  return found;
}
