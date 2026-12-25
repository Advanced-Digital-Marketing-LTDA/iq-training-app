import { and, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { users, vocabularyCards } from '../db/schema.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { DONT_KNOW } from './cards.js';
import { answerCard, cardResult, currentCard, type ShownCard, wordsSince } from './reviews.js';
import { wordNamed, WORDS } from './words.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

const cardsOf = (userId: string) => db.select().from(vocabularyCards).where(eq(vocabularyCards.userId, userId)).orderBy(vocabularyCards.id);
const stored = async (id: number) => (await db.select().from(vocabularyCards).where(eq(vocabularyCards.id, id)))[0]!;
const entryAt = (place: number) => wordNamed(log, WORDS[place]!.word);

async function cardFor(userId: string): Promise<ShownCard> {
  const { card } = await currentCard(db, log, userId);
  if (!card) throw new Error('No card is there to answer');
  return card;
}

/** Answers the next card, and gives its row. */
async function answer(userId: string, isRight: boolean) {
  const { id } = await cardFor(userId);
  const { word, options } = await stored(id);
  await answerCard(db, log, userId, id, isRight ? options.indexOf(word) : DONT_KNOW);
  return stored(id);
}

const timePasses = async (userId: string, hours: number) => {
  await db.update(vocabularyCards).set({ answeredAt: sql`${vocabularyCards.answeredAt} - make_interval(secs => ${hours * 3600})` }).where(eq(vocabularyCards.userId, userId));
};

/** Stores a right answer to all words but the first ones, as if they were known long ago or just now. */
async function knowAllBut(userId: string, first: number, hoursAgo = 0) {
  const rows = WORDS.slice(first).map(({ word }) => ({ userId, word, direction: 'meaning', options: [word, 'x', 'y', 'z'], choice: 0, isRight: true, timeTakenMs: 0, answeredAt: new Date(Date.now() - hoursAgo * 3_600_000) }));
  await db.insert(vocabularyCards).values(rows);
}

describe('the card that is shown', () => {
  it('is the first word of the list for a new user, with four meanings and no answer', async () => {
    const userId = await newUser();
    const card = await cardFor(userId);
    const { word, options } = await stored(card.id);
    expect(word).toBe(WORDS[0]!.word);
    expect(card).toStrictEqual({ id: card.id, asksFor: 'meaning', part: entryAt(0).part, prompt: word, options: options.map(option => wordNamed(log, option).meaning) });
  });

  it('asks for the word the next time', async () => {
    const userId = await newUser();
    await answer(userId, false);
    await timePasses(userId, 1);
    const card = await cardFor(userId);
    const { options } = await stored(card.id);
    expect(card).toStrictEqual({ id: card.id, asksFor: 'word', part: entryAt(0).part, prompt: entryAt(0).meaning, options });
    expect(options).toContain(entryAt(0).word);
  });

  it('stays the same until it is answered, and its time counts from the last look', async () => {
    const userId = await newUser();
    const card = await cardFor(userId);
    await db.update(vocabularyCards).set({ shownAt: sql`now() - interval '1 hour'` }).where(eq(vocabularyCards.id, card.id));
    expect(await cardFor(userId)).toEqual(card);
    expect((await stored(card.id)).timesShown).toBe(2);
    expect((await answer(userId, true)).timeTakenMs).toBeLessThan(60_000);
    expect(await cardsOf(userId)).toHaveLength(1);
  });

  it('is a due word before any new one, also before a new one that was left open', async () => {
    const userId = await newUser();
    const [missed, known] = [await answer(userId, false), await answer(userId, true)];
    const open = await cardFor(userId);
    expect((await stored(open.id)).word).toBe(WORDS[2]!.word);
    await timePasses(userId, 1);
    const again = await cardFor(userId);
    expect((await stored(again.id)).word).toBe(missed.word);
    await answer(userId, true);
    expect((await cardFor(userId)).id).toBe(open.id);
    // The missed word is due after a day, and the known one after a week.
    await timePasses(userId, 24);
    expect((await stored((await cardFor(userId)).id)).word).toBe(missed.word);
    await answer(userId, true);
    expect((await cardFor(userId)).id).toBe(open.id);
    await timePasses(userId, 6 * 24);
    const words = [(await answer(userId, true)).word, (await answer(userId, true)).word];
    expect(new Set(words)).toEqual(new Set([missed.word, known.word]));
    expect((await cardFor(userId)).id).toBe(open.id);
  });

  it('is none when every word waits, with the time until the first is due', async () => {
    const userId = await newUser();
    await knowAllBut(userId, 1);
    await answer(userId, false);
    const { card, waitMs } = (await currentCard(db, log, userId)) as { card: null; waitMs: number };
    expect(card).toBeNull();
    expect(waitMs).toBeGreaterThan(4 * 60_000);
    expect(waitMs).toBeLessThanOrEqual(5 * 60_000);
  });

  it('is one and the same for two requests at once', async () => {
    const userId = await newUser();
    const { waiting } = await db.transaction(async tx => {
      await tx.select().from(users).where(eq(users.id, userId)).for('update');
      const waiting = currentCard(db, log, userId);
      await untilWaiting(tx, '%from "users"%for update%');
      expect(await tx.$count(vocabularyCards, eq(vocabularyCards.userId, userId))).toBe(0);
      return { waiting };
    });
    expect((await waiting).card).toEqual(await cardFor(userId));
    const [row] = await cardsOf(userId);
    const { word, direction, options } = row!;
    await expect(db.insert(vocabularyCards).values({ userId, word, direction, options })).rejects.toMatchObject({ cause: { constraint: 'vocabulary_cards_one_open_each' } });
  });

  it.each([
    ['vocabulary_cards_answer_whole', { choice: 1 }],
    ['vocabulary_cards_answer_whole', { choice: 1, isRight: false, timeTakenMs: 1 }],
    ['vocabulary_cards_options', { options: ['a', 'b', 'c'] }],
    ['vocabulary_cards_options', { word: 'e' }],
    ['vocabulary_cards_options', { direction: 'other' }],
    ['vocabulary_cards_ranges', { timesShown: 0 }],
    ['vocabulary_cards_ranges', { choice: 5, isRight: false, timeTakenMs: 1, answeredAt: new Date() }],
    ['vocabulary_cards_ranges', { choice: -1, isRight: false, timeTakenMs: 1, answeredAt: new Date() }],
    ['vocabulary_cards_ranges', { choice: 1, isRight: false, timeTakenMs: -1, answeredAt: new Date() }]
  ])('is never stored broken: %s, %o', async (constraint, broken) => {
    const card = { userId: await newUser(), word: 'a', direction: 'word', options: ['a', 'b', 'c', 'd'] };
    await expect(db.insert(vocabularyCards).values({ ...card, ...broken })).rejects.toMatchObject({ cause: { constraint } });
    await db.insert(vocabularyCards).values(card);
  });

  it('fails loudly on a stored word that is not in the list', async () => {
    const userId = await newUser();
    await cardFor(userId);
    await db.update(vocabularyCards).set({ options: [WORDS[0]!.word, 'other', 'y', 'z'] }).where(eq(vocabularyCards.userId, userId));
    await expect(cardFor(userId)).rejects.toThrow('No word "other" in the vocabulary');
  });
});

describe('an answer', () => {
  it('is right for the word itself, and wrong for any other and for "I don’t know"', async () => {
    const userId = await newUser();
    const seen = new Set<string>();
    for (const choice of [0, 1, 2, 3, DONT_KNOW]) {
      const { id } = await cardFor(userId);
      const { word, options } = await stored(id);
      await answerCard(db, log, userId, id, choice);
      expect(await stored(id)).toMatchObject({ choice, isRight: options[choice] === word });
      seen.add(word);
    }
    expect(seen.size).toBe(5);
  });

  it('can be sent again but not changed', async () => {
    const userId = await newUser();
    const { id } = await cardFor(userId);
    await answerCard(db, log, userId, id, 1);
    const row = await stored(id);
    await answerCard(db, log, userId, id, 1);
    await expect(answerCard(db, log, userId, id, 2)).rejects.toMatchObject({ reason: 'already-answered' });
    expect(await stored(id)).toEqual(row);
  });

  it.each([-1, 5, 0.5, Number.NaN])('is refused when there is no such option: %d', async choice => {
    const userId = await newUser();
    const { id } = await cardFor(userId);
    await expect(answerCard(db, log, userId, id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, cardId: id, reason: 'no-such-option', msg: 'Word request refused' });
    expect((await stored(id)).answeredAt).toBeNull();
  });

  it('waits while the next card of the same user is looked up, so the word is not asked twice', async () => {
    const userId = await newUser();
    const { id } = await cardFor(userId);
    const { waiting } = await db.transaction(async tx => {
      await tx.select().from(users).where(eq(users.id, userId)).for('update');
      const waiting = answerCard(db, log, userId, id, DONT_KNOW);
      await untilWaiting(tx, '%from "users"%for update%');
      expect((await tx.select().from(vocabularyCards).where(eq(vocabularyCards.id, id)))[0]!.answeredAt).toBeNull();
      return { waiting };
    });
    await waiting;
    expect((await stored(id)).choice).toBe(DONT_KNOW);
  });

  it('is only for the user’s own cards', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const { id } = await cardFor(userId);
    for (const [who, card] of [[other, id], [userId, 0], [userId, Number.NaN], [userId, 2 ** 60]] as const) {
      await expect(answerCard(db, log, who, card, 0)).rejects.toMatchObject({ reason: 'not-found' });
      await expect(cardResult(db, log, who, card)).rejects.toMatchObject({ reason: 'not-found' });
    }
    expect((await stored(id)).answeredAt).toBeNull();
  });
});

describe('the result of a card', () => {
  it('is refused before the answer', async () => {
    const userId = await newUser();
    const { id } = await cardFor(userId);
    await expect(cardResult(db, log, userId, id)).rejects.toMatchObject({ reason: 'not-answered' });
  });

  it('explains the word and the others, and tells when it was due again after that answer', async () => {
    const userId = await newUser();
    const first = await answer(userId, false);
    const { word, part, meaning, example } = entryAt(0);
    expect(await cardResult(db, log, userId, first.id)).toStrictEqual({
      id: first.id,
      entry: { word, part, meaning, example },
      options: first.options.map(option => ({ word: option, meaning: wordNamed(log, option).meaning })),
      answer: first.options.indexOf(word),
      choice: DONT_KNOW,
      isRight: false,
      gapMs: 5 * 60_000
    });
    await timePasses(userId, 1);
    const second = await answer(userId, true);
    await timePasses(userId, 24);
    const third = await answer(userId, true);
    expect([first, second, third].map(row => row.word)).toEqual([word, word, word]);
    const gaps = [];
    for (const { id } of [first, second, third]) gaps.push((await cardResult(db, log, userId, id)).gapMs / 3_600_000);
    expect(gaps).toEqual([5 / 60, 16, 64]);
    expect(await cardResult(db, log, userId, second.id)).toMatchObject({ isRight: true, choice: second.options.indexOf(word) });
  });
});

describe('what is done of the words since the session started', () => {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

  it('is the time of this user from then on, and there is more while new words are left', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const start = hoursAgo(1);
    expect(await wordsSince(db, log, userId, start)).toEqual({ ms: 0, isAnyLeft: true });
    const [before, { id }] = [await answer(userId, true), await answer(userId, true)];
    await db.update(vocabularyCards).set({ timeTakenMs: 40_000 }).where(eq(vocabularyCards.userId, userId));
    await db.update(vocabularyCards).set({ answeredAt: hoursAgo(2) }).where(eq(vocabularyCards.id, before.id));
    await db.update(vocabularyCards).set({ timeTakenMs: 30_000 }).where(eq(vocabularyCards.id, id));
    expect(await wordsSince(db, log, userId, start)).toEqual({ ms: 30_000, isAnyLeft: true });
    expect(await wordsSince(db, log, other, start)).toEqual({ ms: 0, isAnyLeft: true });
  });

  it('leaves nothing once all words due at the start are answered, even when a missed one is due again', async () => {
    const userId = await newUser();
    await knowAllBut(userId, 1, 2);
    await answer(userId, false);
    await timePasses(userId, 3);
    expect(await wordsSince(db, log, userId, hoursAgo(1))).toMatchObject({ isAnyLeft: true });
    await answer(userId, false);
    expect(await wordsSince(db, log, userId, hoursAgo(1))).toMatchObject({ isAnyLeft: false });
    await db.update(vocabularyCards).set({ answeredAt: hoursAgo(0.5) }).where(and(eq(vocabularyCards.userId, userId), eq(vocabularyCards.word, WORDS[0]!.word), sql`${vocabularyCards.answeredAt} > ${hoursAgo(1).toISOString()}::timestamptz`));
    expect((await cardFor(userId)).asksFor).toBe('meaning');
    expect(await wordsSince(db, log, userId, hoursAgo(1))).toMatchObject({ isAnyLeft: false });
    expect(await db.$count(vocabularyCards, and(eq(vocabularyCards.userId, userId), isNull(vocabularyCards.answeredAt)))).toBe(1);
  });
});
