import { asc, eq, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { weeksShown } from '../checks/chart.js';
import { type Overview, scoreOf } from './checks/checks.js';
import type { Database } from './db/client.js';
import { checks, practiceQuestions } from './db/schema.js';
import { logsOf } from './habits/log.js';
import { type DailyLog, dayOf, type WeekHabits, weeklyHabits } from './habits/weeks.js';
import { currentPlan, practicedMs } from './planner/session.js';
import { type AreaMinutes, MINUTE, type Review } from './planner/time.js';
import { AREA_NAMES, type AreaName, areaOf } from './questions/areas.js';
import { PRACTICE_TYPES } from './questions/index.js';
import { storedType } from './questions/stored-type.js';

export interface ProgressReport {
  /** Null until the first check is finished. */
  trend: Overview['trend'];
  /** How many weeks the charts reach. */
  weeks: number;
  habits: WeekHabits[];
  /** The latest day first. */
  logs: DailyLog[];
  areas: { area: AreaName; planned: number; practiced: number }[];
  /** The last look at the plan that moved time, or the last one when none did. */
  review: Review | null;
}

/** The whole minutes that a user practiced each area, in lessons and mixed problems. */
async function practicedMinutes(db: Database, logger: Logger, userId: string): Promise<AreaMinutes> {
  const rows = await db
    .select({ type: practiceQuestions.type, id: sql<number>`max(${practiceQuestions.id})::float8`, ms: practicedMs(null) })
    .from(practiceQuestions)
    .where(eq(practiceQuestions.userId, userId))
    .groupBy(practiceQuestions.type);
  const spent = Object.fromEntries(AREA_NAMES.map(area => [area, 0])) as AreaMinutes;
  for (const row of rows) spent[areaOf(storedType(logger, 'Practice', PRACTICE_TYPES, userId, row))] += row.ms;
  for (const area of AREA_NAMES) spent[area] = Math.floor(spent[area] / MINUTE);
  return spent;
}

/** Everything that the progress page shows, worked out from the stored answers and logs. */
export async function progressOf(db: Database, logger: Logger, userId: string): Promise<ProgressReport> {
  const trend = await scoreOf(db, logger, userId);
  const { minutes, reviews } = await currentPlan(db, logger, userId);
  const practiced = await practicedMinutes(db, logger, userId);
  const logs = await logsOf(db, logger, userId);
  const [first] = await db.select({ startedAt: checks.startedAt }).from(checks).where(eq(checks.userId, userId)).orderBy(asc(checks.week)).limit(1);
  // The first log from that check on tells where the user was then. Later ones can come from another time zone.
  const start = first && logs.map(log => ({ log, day: dayOf(first.startedAt, log.utcOffsetMinutes) })).findLast(({ log, day }) => log.day >= day)?.day;
  const weeks = weeksShown(trend?.checks.at(-1)!.week ?? 0);
  const report = {
    trend,
    weeks,
    habits: start ? weeklyHabits(start, logs, weeks) : [],
    logs,
    areas: AREA_NAMES.map(area => ({ area, planned: minutes[area], practiced: practiced[area] })),
    review: reviews.findLast(({ to }) => to !== null) ?? reviews.at(-1) ?? null
  };
  logger.debug({ userId, areas: report.areas, review: report.review, logs: logs.length, daysInWeeks: report.habits.reduce((sum, { days }) => sum + days, 0) }, 'Progress looked up');
  return report;
}
