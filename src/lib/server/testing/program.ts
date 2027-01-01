import { eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import type { Logger } from 'pino';
import type { Database } from '../db/client.js';
import { practiceQuestions } from '../db/schema.js';
import { saveLog } from '../habits/log.js';
import { dayOf, daysAfter } from '../habits/weeks.js';
import { answerQuestion, currentQuestion } from '../practice/practice.js';
import { areaOf } from '../questions/areas.js';
import type { CheckType } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { checkTaker } from './checks.js';

const WEEKS = 12;
const DAYS_A_WEEK = 5;

/** What a simulated user logs for a day of the program. They sleep less from week 6 on. */
const habitsOn = (day: number) => ({ sleepMinutes: day < 6 * 7 ? 465 : 405, exerciseMinutes: (day % 7) * 10 });

/**
 * Takes a user through all 12 weeks: the check of each week, some practice and the log of every day, stored through the app's own code.
 * They solve every question up to a level, which goes from 2 to 5 over the weeks, and in numbers to 10 by week 4.
 */
export async function takeProgram(db: Database, log: Logger, userId: string): Promise<void> {
  const { takeCheck, daysPass } = checkTaker(db, log);
  const random = createRandom(randomUUID());
  const start = daysAfter(dayOf(new Date()), -WEEKS * 7);
  for (let week = 0; week <= WEEKS; week++) {
    const share = week / WEEKS;
    await takeCheck(userId, (_, level, type) => level <= (areaOf(type as CheckType) === 'numbers' ? 2 + 8 * Math.min(1, 3 * share) : 2 + 3 * share));
    if (week === WEEKS) break;
    for (let i = 0; i < DAYS_A_WEEK; i++) {
      const { id } = await currentQuestion(db, log, userId);
      await answerQuestion(db, log, userId, id, random.int(0, 3));
      await db.update(practiceQuestions).set({ timeTakenMs: 240_000 }).where(eq(practiceQuestions.id, id));
    }
    for (let day = week * 7; day < (week + 1) * 7; day++) await saveLog(db, log, userId, { day: daysAfter(start, day), ...habitsOn(day), utcOffsetMinutes: 0 });
    await daysPass(userId, 7);
    await db.update(practiceQuestions).set({ answeredAt: sql`${practiceQuestions.answeredAt} - interval '7 days'` }).where(eq(practiceQuestions.userId, userId));
  }
}
