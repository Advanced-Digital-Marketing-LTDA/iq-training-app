import { desc, eq, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Database } from '../db/client.js';
import { dailyLogs } from '../db/schema.js';
import { type DailyLog, dayOf, daysAfter } from './weeks.js';

/** How many days back a log can be made up for. */
const DAYS_BACK = 7;
const DAY_MINUTES = 24 * 60;

const numberText = z.string().regex(/^\d+(\.\d+)?$/).transform(Number);
const offsetText = z.string().regex(/^-?\d+$/).transform(Number).refine(minutes => minutes >= -12 * 60 && minutes <= 14 * 60);

const MESSAGES = {
  unsent: 'Your browser did not send its time zone. Reload the page and save again.',
  offset: 'Your browser gave a time zone that does not exist.',
  day: 'Pick a day of the last week.',
  sleep: 'Enter your sleep in hours, from 0 to 24, in steps of a quarter.',
  exercise: 'Enter your exercise in whole minutes, from 0 to 1440.'
};

/** The log that a form sends, or what is wrong with it. */
export function readLog(fields: FormData, logger: Logger, now: Date): { log: DailyLog } | { message: string } {
  const refuse = (err: z.ZodError, field = err.issues[0]!.path[0] as keyof typeof MESSAGES) => {
    logger.warn({ field, err }, 'Daily log refused');
    return { message: MESSAGES[field] };
  };
  const sent = Object.fromEntries(fields);
  const zone = z.object({ offset: offsetText }).safeParse(sent);
  if (!zone.success) return refuse(zone.error, sent.offset ? 'offset' : 'unsent');
  const today = dayOf(now, zone.data.offset);
  const form = z.object({
    day: z.iso.date().refine(day => day >= daysAfter(today, -DAYS_BACK) && day <= today),
    sleep: numberText.refine(hours => hours <= 24 && Number.isInteger(hours * 4)),
    exercise: numberText.refine(minutes => minutes <= DAY_MINUTES && Number.isInteger(minutes))
  });
  const read = form.safeParse(sent);
  if (!read.success) return refuse(read.error);
  const { day, sleep, exercise } = read.data;
  return { log: { day, sleepMinutes: sleep * 60, exerciseMinutes: exercise, utcOffsetMinutes: zone.data.offset } };
}

/** Stores the log of a day in place of the one it had. The time zone stays the first one sent, since a day can be corrected from elsewhere. */
export async function saveLog(db: Database, logger: Logger, userId: string, { day, sleepMinutes, exerciseMinutes, utcOffsetMinutes }: DailyLog): Promise<void> {
  await db
    .insert(dailyLogs)
    .values({ userId, day, sleepMinutes, exerciseMinutes, utcOffsetMinutes })
    .onConflictDoUpdate({ target: [dailyLogs.userId, dailyLogs.day], set: { sleepMinutes, exerciseMinutes, loggedAt: sql`now()` } });
  logger.debug({ userId, day }, 'Daily log saved');
}

/** All logs of a user, the latest day first. */
export async function logsOf(db: Database, logger: Logger, userId: string): Promise<DailyLog[]> {
  const logs = await db
    .select({ day: dailyLogs.day, sleepMinutes: dailyLogs.sleepMinutes, exerciseMinutes: dailyLogs.exerciseMinutes, utcOffsetMinutes: dailyLogs.utcOffsetMinutes })
    .from(dailyLogs)
    .where(eq(dailyLogs.userId, userId))
    .orderBy(desc(dailyLogs.day));
  logger.debug({ userId, count: logs.length }, 'Daily logs looked up');
  return logs;
}
