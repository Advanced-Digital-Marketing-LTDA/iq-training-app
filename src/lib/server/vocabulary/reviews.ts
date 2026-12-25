import { randomUUID } from 'node:crypto';
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import { answerNow, lockUser } from '../db/answers.js';
import type { Database, Transaction } from '../db/client.js';
import { vocabularyCards } from '../db/schema.js';
import { createRandom } from '../questions/random.js';
import { refuse as refuseRequest, type RefusalReason } from '../refusal.js';
import { type Direction, directionAfter, DONT_KNOW, drawOptions } from './cards.js';
import { GAP_DAYS, nextWord, spentMs, type Standing, standings } from './schedule.js';
import { type Word, wordNamed, WORDS } from './words.js';

type Row = typeof vocabularyCards.$inferSelect;
const NAMES = WORDS.map(({ word }) => word);

/** What the user sees before answering: a word with four meanings, or a meaning with four words. */
export interface ShownCard {
  id: number;
  asksFor: Direction;
  part: Word['part'];
  prompt: string;
  options: string[];
}

/** What the user sees after answering. */
export interface CardResult {
  id: number;
  entry: Omit<Word, 'near'>;
  options: Pick<Word, 'word' | 'meaning'>[];
  answer: number;
  choice: number;
  isRight: boolean;
  /** The days from the answer to the next review. 0 stands for five minutes. */
  gapDays: number;
}

function refuse(logger: Logger, userId: string, cardId: number, reason: RefusalReason): never {
  refuseRequest(logger, 'Word', reason, { userId, cardId });
}

/** The answers of a user in the order they were given. */
async function answersOf(db: Database | Transaction, logger: Logger, userId: string) {
  const { id, word, isRight, answeredAt, timeTakenMs } = vocabularyCards;
  const rows = await db
    .select({ id, word, isRight, answeredAt, timeTakenMs })
    .from(vocabularyCards)
    .where(and(eq(vocabularyCards.userId, userId), isNotNull(answeredAt)))
    .orderBy(asc(answeredAt), asc(id));
  logger.debug({ userId, answers: rows.length }, 'Word answers looked up');
  // An answered card has all of these.
  return rows.map(row => ({ ...row, isRight: row.isRight!, answeredAt: row.answeredAt!, timeTakenMs: row.timeTakenMs! }));
}

function show(logger: Logger, { id, word, direction, options }: Row): ShownCard {
  const { part, meaning } = wordNamed(logger, word);
  // The database takes no other direction than these two.
  return direction === 'word' ? { id, asksFor: 'word', part, prompt: meaning, options } : { id, asksFor: 'meaning', part, prompt: word, options: options.map(option => wordNamed(logger, option).meaning) };
}

/** The card of the word that comes next. When every word waits for its review, how long the first one still has to wait. */
export function currentCard(db: Database, logger: Logger, userId: string): Promise<{ card: ShownCard } | { card: null; waitMs: number }> {
  return db.transaction(async tx => {
    await lockUser(tx, logger, userId);
    const all = standings(await answersOf(tx, logger, userId));
    const now = new Date();
    const word = nextWord(NAMES, all, now);
    if (word !== null) return { card: (await resume(tx, logger, userId, word)) ?? (await askNew(tx, logger, userId, word, all.get(word))) };
    const waitMs = Math.min(...[...all.values()].map(({ dueAt }) => dueAt.getTime())) - now.getTime();
    logger.debug({ userId, waitMs }, 'No word is due');
    return { card: null, waitMs };
  });
}

async function resume(db: Transaction, logger: Logger, userId: string, word: string): Promise<ShownCard | null> {
  const [row] = await db
    .update(vocabularyCards)
    .set({ shownAt: sql`clock_timestamp()`, timesShown: sql`${vocabularyCards.timesShown} + 1` })
    .where(and(eq(vocabularyCards.userId, userId), eq(vocabularyCards.word, word), isNull(vocabularyCards.answeredAt)))
    .returning();
  if (!row) return null;
  logger.debug({ userId, cardId: row.id, word, timesShown: row.timesShown }, 'Word card resumed');
  return show(logger, row);
}

async function askNew(db: Transaction, logger: Logger, userId: string, word: string, before: Standing | undefined): Promise<ShownCard> {
  const card = { word, direction: directionAfter(before?.answers ?? 0), options: drawOptions(createRandom(randomUUID()), logger, word) };
  const [row] = await db
    .insert(vocabularyCards)
    .values({ userId, ...card })
    .returning();
  logger.debug({ userId, cardId: row!.id, ...card, isNew: !before }, 'Word card asked');
  return show(logger, row!);
}

async function ownCard(db: Database, logger: Logger, userId: string, cardId: number): Promise<Row> {
  if (!Number.isSafeInteger(cardId)) refuse(logger, userId, cardId, 'not-found');
  const [row] = await db
    .select()
    .from(vocabularyCards)
    .where(and(eq(vocabularyCards.id, cardId), eq(vocabularyCards.userId, userId)));
  return row ?? refuse(logger, userId, cardId, 'not-found');
}

/** Records the user's answer. It can't be changed, but the same one can be sent again. */
export async function answerCard(db: Database, logger: Logger, userId: string, cardId: number, choice: number): Promise<void> {
  const { word, options } = await ownCard(db, logger, userId, cardId);
  if (choice !== DONT_KNOW && options[choice] === undefined) refuse(logger, userId, cardId, 'no-such-option');
  const [saved] = await db
    .update(vocabularyCards)
    .set(answerNow(vocabularyCards.shownAt, choice, options[choice] === word))
    .where(and(eq(vocabularyCards.id, cardId), eq(vocabularyCards.userId, userId), isNull(vocabularyCards.answeredAt)))
    .returning();
  if (saved) {
    logger.debug({ userId, cardId, word, choice, isRight: saved.isRight, timeTakenMs: saved.timeTakenMs }, 'Word card answered');
    return;
  }
  if ((await ownCard(db, logger, userId, cardId)).choice !== choice) refuse(logger, userId, cardId, 'already-answered');
  logger.debug({ userId, cardId, choice }, 'Word answer sent again');
}

/** A card the user has answered, with the meanings. Refused before that, so nobody gets help first. */
export async function cardResult(db: Database, logger: Logger, userId: string, cardId: number): Promise<CardResult> {
  const { word, options, choice, isRight } = await ownCard(db, logger, userId, cardId);
  if (choice === null) refuse(logger, userId, cardId, 'not-answered');
  const answers = await answersOf(db, logger, userId);
  const { stage } = standings(answers.slice(0, answers.findIndex(({ id }) => id === cardId) + 1)).get(word)!;
  const { part, meaning, example } = wordNamed(logger, word);
  logger.debug({ userId, cardId, stage }, 'Word card explained');
  return {
    id: cardId,
    entry: { word, part, meaning, example },
    options: options.map(option => ({ word: option, meaning: wordNamed(logger, option).meaning })),
    answer: options.indexOf(word),
    choice,
    isRight: isRight!,
    gapDays: GAP_DAYS[stage]!
  };
}

/**
 * The time spent on words since then, and whether any is left for it: a new one, or one that was due by then.
 * One that comes due later is not, so what is done stays done.
 */
export async function wordsSince(db: Database, logger: Logger, userId: string, start: Date): Promise<{ ms: number; isAnyLeft: boolean }> {
  const answers = await answersOf(db, logger, userId);
  const since = { ms: spentMs(answers, start), isAnyLeft: nextWord(NAMES, standings(answers), start) !== null };
  logger.debug({ userId, start, ...since }, 'Word reviews counted');
  return since;
}
