import { randomInt } from 'node:crypto';
import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { lockUser, timeNow } from '../db/answers.js';
import type { Database, Transaction } from '../db/client.js';
import { nBackRounds } from '../db/schema.js';
import { MAX_SEED } from '../questions/index.js';
import { refuse as refuseRequest, type RefusalReason } from '../refusal.js';
import { FIRST_LEVEL, levelAfterRound, nBackRound, type Pressed, scoreRound, type Stream, STREAMS, type Trial } from './n-back.js';

type Row = typeof nBackRounds.$inferSelect;

/** What the user needs to play a round. */
export interface ShownRound {
  id: number;
  seed: number;
  level: number;
  back: number;
  trials: Trial[];
}

export interface RoundResult {
  id: number;
  level: number;
  back: number;
  /** The matches of each stream, and the ones that were missed or pressed for nothing. */
  streams: Record<Stream, { matches: number; missed: number; extra: number }>;
  nextLevel: number;
}

function refuse(logger: Logger, userId: string, roundId: number, reason: RefusalReason): never {
  refuseRequest(logger, 'Exercise', reason, { userId, roundId });
}

const mistakesOf = ({ placeMistakes, letterMistakes }: Row) => ({ place: placeMistakes!, letter: letterMistakes! });

/** The level that the last finished round leads to. */
async function nextLevel(db: Transaction, userId: string): Promise<number> {
  const [last] = await db
    .select()
    .from(nBackRounds)
    .where(and(eq(nBackRounds.userId, userId), isNotNull(nBackRounds.answeredAt)))
    .orderBy(desc(nBackRounds.id))
    .limit(1);
  return last ? levelAfterRound(last.level, mistakesOf(last)) : FIRST_LEVEL;
}

/** A round to play. One that was shown before but not finished gets new trials. */
export function openRound(db: Database, logger: Logger, userId: string): Promise<ShownRound> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    const seed = randomInt(MAX_SEED + 1);
    const [again] = await tx
      .update(nBackRounds)
      .set({ seed, shownAt: sql`clock_timestamp()`, timesShown: sql`${nBackRounds.timesShown} + 1` })
      .where(and(eq(nBackRounds.userId, userId), isNull(nBackRounds.answeredAt)))
      .returning();
    const [row] = again ? [again] : await tx.insert(nBackRounds).values({ userId, level: await nextLevel(tx, userId), seed }).returning();
    const { id, level, timesShown } = row!;
    logger.debug({ userId, roundId: id, questionLevel: level, seed, timesShown }, 'N-back round shown');
    const { back, trials } = nBackRound(logger, level, seed);
    return { id, seed, level, back, trials };
  });
}

async function ownRound(db: Database | Transaction, logger: Logger, userId: string, roundId: number): Promise<Row> {
  if (!Number.isSafeInteger(roundId)) refuse(logger, userId, roundId, 'no-round');
  const [row] = await db
    .select()
    .from(nBackRounds)
    .where(and(eq(nBackRounds.id, roundId), eq(nBackRounds.userId, userId)));
  return row ?? refuse(logger, userId, roundId, 'no-round');
}

const isSame = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((value, i) => value === b[i]);

/** Records what the user pressed in a round. It can't be changed, but the same can be sent again. */
export function finishRound(db: Database, logger: Logger, userId: string, roundId: number, seed: number, pressed: Pressed): Promise<void> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    const row = await ownRound(tx, logger, userId, roundId);
    if (Number.isNaN(seed)) refuse(logger, userId, roundId, 'broken-round');
    if (row.seed !== seed) refuse(logger, userId, roundId, 'round-replaced');
    if (row.answeredAt) {
      if (!isSame(row.placePresses!, pressed.place) || !isSame(row.letterPresses!, pressed.letter)) refuse(logger, userId, roundId, 'already-finished');
      logger.debug({ userId, roundId }, 'N-back round sent again');
      return;
    }
    const { back, trials, matches } = nBackRound(logger, row.level, seed);
    // Trials go up and come once, and the first ones have nothing to match.
    const isPossible = (presses: readonly number[]) => presses.every((trial, i) => Number.isInteger(trial) && trial >= back && trial < trials.length && (i === 0 || trial > presses[i - 1]!));
    if (!STREAMS.every(stream => isPossible(pressed[stream]))) refuse(logger, userId, roundId, 'broken-round');
    const mistakes = scoreRound(matches, pressed);
    await tx
      .update(nBackRounds)
      .set({ placePresses: pressed.place, letterPresses: pressed.letter, placeMistakes: mistakes.place, letterMistakes: mistakes.letter, ...timeNow(nBackRounds.shownAt) })
      .where(eq(nBackRounds.id, row.id));
    logger.debug({ userId, roundId, questionLevel: row.level, mistakes }, 'N-back round finished');
  });
}

/** How a finished round went. */
export async function roundResult(db: Database, logger: Logger, userId: string, roundId: number): Promise<RoundResult> {
  const row = await ownRound(db, logger, userId, roundId);
  if (!row.answeredAt) refuse(logger, userId, roundId, 'not-finished');
  const { back, matches } = nBackRound(logger, row.level, row.seed);
  const pressed: Pressed = { place: row.placePresses!, letter: row.letterPresses! };
  const inStream = (stream: Stream) => ({
    matches: matches[stream].length,
    missed: matches[stream].filter(trial => !pressed[stream].includes(trial)).length,
    extra: pressed[stream].filter(trial => !matches[stream].includes(trial)).length
  });
  logger.debug({ userId, roundId }, 'N-back round looked up');
  return { id: row.id, level: row.level, back, streams: { place: inStream('place'), letter: inStream('letter') }, nextLevel: levelAfterRound(row.level, mistakesOf(row)) };
}
