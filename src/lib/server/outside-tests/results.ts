import { and, desc, eq, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { z } from 'zod';
import { OUTSIDE_TESTS, type OutsideTest } from '../../outside-tests/tests.js';
import type { Database } from '../db/client.js';
import { outsideTests } from '../db/schema.js';
import { dayOf, daysAfter } from '../habits/weeks.js';
import { refuse } from '../refusal.js';

export interface OutsideResult {
  test: OutsideTest;
  /** The day where the user was, as 2026-03-01. */
  takenOn: string;
  /** The full scale score. */
  score: number;
}

const FIRST_DAY = '1950-01-01';
const LOWEST = 40;
const HIGHEST = 160;
/** Some other tests have a wider scale. */
const HIGHEST_OTHER = 200;

const MESSAGES = {
  test: 'Pick a test from the list.',
  day: 'Enter the day you took the test. It can’t be in the future.',
  score: `Enter your full scale score as a whole number, from ${LOWEST} to ${HIGHEST}, or to ${HIGHEST_OTHER} for another test.`
};

const testName = z.enum(OUTSIDE_TESTS);

/** The result that a form sends, or what is wrong with it. */
export function readResult(fields: FormData, logger: Logger, now: Date): { result: OutsideResult } | { message: string } {
  // It can be tomorrow already where the user is.
  const lastDay = daysAfter(dayOf(now), 1);
  const form = z
    .object({
      test: testName,
      day: z.iso.date().refine(day => day >= FIRST_DAY && day <= lastDay),
      score: z.string().regex(/^\d+$/).transform(Number).refine(score => score >= LOWEST && score <= HIGHEST_OTHER)
    })
    .refine(({ test, score }) => test === 'other' || score <= HIGHEST, { path: ['score'] });
  const read = form.safeParse(Object.fromEntries(fields));
  if (read.success) return { result: { test: read.data.test, takenOn: read.data.day, score: read.data.score } };
  const field = read.error.issues[0]!.path[0] as keyof typeof MESSAGES;
  logger.warn({ field, err: read.error }, 'Outside test refused');
  return { message: MESSAGES[field] };
}

/** Stores a result in place of the one that the user had for the same test and day. */
export async function saveResult(db: Database, logger: Logger, userId: string, { test, takenOn, score }: OutsideResult): Promise<void> {
  await db
    .insert(outsideTests)
    .values({ userId, test, takenOn, score })
    .onConflictDoUpdate({ target: [outsideTests.userId, outsideTests.test, outsideTests.takenOn], set: { score, savedAt: sql`now()` } });
  logger.debug({ userId, test, takenOn }, 'Outside test saved');
}

/** Removes a result of this user. */
export async function removeResult(db: Database, logger: Logger, userId: string, fields: FormData): Promise<void> {
  const sent = z.object({ test: testName, day: z.iso.date() }).safeParse(Object.fromEntries(fields));
  if (!sent.success) return refuse(logger, 'Outside test', 'no-result', { userId, cause: sent.error });
  const { test, day } = sent.data;
  const { rowCount } = await db.delete(outsideTests).where(and(eq(outsideTests.userId, userId), eq(outsideTests.test, test), eq(outsideTests.takenOn, day)));
  if (rowCount === 0) refuse(logger, 'Outside test', 'no-result', { userId, test, day });
  logger.debug({ userId, test, takenOn: day }, 'Outside test removed');
}

/** Which tests a user entered, the latest day first. The scores stay out, because the app never shows an IQ number. */
export async function resultsOf(db: Database, logger: Logger, userId: string): Promise<Omit<OutsideResult, 'score'>[]> {
  const results = await db
    .select({ test: outsideTests.test, takenOn: outsideTests.takenOn })
    .from(outsideTests)
    .where(eq(outsideTests.userId, userId))
    .orderBy(desc(outsideTests.takenOn), outsideTests.test);
  logger.debug({ userId, count: results.length }, 'Outside tests looked up');
  return results;
}
