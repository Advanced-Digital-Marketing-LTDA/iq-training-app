import { and, eq, isNull, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { users, vocabularyCards } from '../db/schema.js';
import { forSome, notWholeFrom } from '../testing/arbitraries.js';
import { appConnection, refusesEach, untilWaiting } from '../testing/database.js';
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

/** A card that could be stored. */
const CARD = { word: 'a', direction: 'word', options: ['a', 'b', 'c', 'd'] };
const anyChoice = fc.integer({ min: 0, max: DONT_KNOW });
const notInTheList = fc.string({ unit: 'grapheme-ascii', minLength: 1 }).filter(word => !WORDS.some(entry => entry.word === word));
const DAY_HOURS = 24;

describe('the card that is shown', () => {
  it('is the first word of the list for a new user, with four meanings and no answer', async () => {
    const userId = await newUser();
    const card = await cardFor(userId);
    const { word, options } = await stored(card.id);
    expect(word).toBe(WORDS[0]!.word);
    expect(card).toStrictEqual({ id: card.id, asksFor: 'meaning', part: entryAt(0).part, prompt: word, options: options.map(option => wordNamed(log, option).meaning) });
  });

  it('asks for the meaning and for the word in turn', async () => {
    await forSome(fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }), async results => {
      const userId = await newUser();
      for (const isRight of results) {
        await answer(userId, isRight);
        // Long enough for any answer to come due again.
        await timePasses(userId, 100 * DAY_HOURS);
      }
      const card = await cardFor(userId);
      const { options } = await stored(card.id);
      const { part, meaning, word } = entryAt(0);
      if (results.length % 2 === 1) {
        expect(card).toStrictEqual({ id: card.id, asksFor: 'word', part, prompt: meaning, options });
        expect(options).toContain(word);
      } else expect(card).toMatchObject({ asksFor: 'meaning', prompt: word });
    });
  });

  it('stays the same until it is answered, and its time counts from the last look', async () => {
    await forSome(fc.record({ looks: fc.integer({ min: 2, max: 4 }), hours: fc.integer({ min: 1, max: 1000 }) }), async ({ looks, hours }) => {
      const userId = await newUser();
      const card = await cardFor(userId);
      await db.update(vocabularyCards).set({ shownAt: sql`now() - make_interval(hours => ${hours})` }).where(eq(vocabularyCards.id, card.id));
      for (let look = 1; look < looks; look++) expect(await cardFor(userId)).toEqual(card);
      expect((await stored(card.id)).timesShown).toBe(looks);
      expect((await answer(userId, true)).timeTakenMs).toBeLessThan(60_000);
      expect(await cardsOf(userId)).toHaveLength(1);
    });
  });

  it('is a due word before any new one, the longest due first, and then the new one that was left open', async () => {
    await forSome(fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }), async results => {
      const userId = await newUser();
      const answered = [];
      for (const isRight of results) answered.push((await answer(userId, isRight)).word);
      const open = await cardFor(userId);
      expect((await stored(open.id)).word).toBe(WORDS[results.length]!.word);
      // Every word is due by now: a missed one has been since minutes after its answer, a known one since a week after it.
      await timePasses(userId, 8 * DAY_HOURS);
      const due = [...answered.filter((_, i) => !results[i]), ...answered.filter((_, i) => results[i])];
      for (const word of due) expect((await answer(userId, true)).word).toBe(word);
      expect((await cardFor(userId)).id).toBe(open.id);
    });
  });

  it('is none when every word waits, with the time until the first is due', async () => {
    await forSome(
      fc.boolean(),
      async isRight => {
        const userId = await newUser();
        await knowAllBut(userId, 1);
        await answer(userId, isRight);
        const { card, waitMs } = (await currentCard(db, log, userId)) as { card: null; waitMs: number };
        const gap = isRight ? (7 * DAY_HOURS - 8) * 3_600_000 : 5 * 60_000;
        expect(card).toBeNull();
        expect(waitMs).toBeGreaterThan(gap - 60_000);
        expect(waitMs).toBeLessThanOrEqual(gap);
      },
      2
    );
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

  it('keeps an answer whole', async () => {
    const userId = await newUser();
    const parts = fc.subarray(Object.entries({ choice: 1, isRight: false, timeTakenMs: 1, answeredAt: new Date() }), { minLength: 1, maxLength: 3 }).map(entries => Object.fromEntries(entries));
    await refusesEach(change => db.insert(vocabularyCards).values({ userId, ...CARD, ...change }), parts, 'vocabulary_cards_answer_whole');
  });

  it('has four options with the word among them, and a known direction', async () => {
    const userId = await newUser();
    const insert = (change: object) => db.insert(vocabularyCards).values({ userId, ...CARD, ...change });
    const broken = fc.oneof(
      // The word first, then too few or too many others.
      fc.record({ options: fc.array(fc.constantFrom('b', 'c'), { maxLength: 8 }).filter(others => others.length !== 3).map(others => ['a', ...others]) }),
      fc.record({ word: notInTheList.filter(word => !CARD.options.includes(word)) }),
      fc.record({ direction: fc.string({ unit: 'grapheme-ascii' }).filter(direction => direction !== 'word' && direction !== 'meaning') })
    );
    await refusesEach(insert, broken, 'vocabulary_cards_options');
    await insert({});
  });

  it('is never stored out of range', async () => {
    const userId = await newUser();
    const answered = { choice: 1, isRight: false, timeTakenMs: 1, answeredAt: new Date() };
    const below = (min: number) => fc.integer({ min: min - 1000, max: min - 1 });
    const broken = fc.oneof(fc.record({ timesShown: below(1) }), fc.record({ choice: fc.oneof(below(0), fc.integer({ min: DONT_KNOW + 1, max: 1000 })) }), fc.record({ timeTakenMs: below(0) }));
    await refusesEach(change => db.insert(vocabularyCards).values({ userId, ...CARD, ...answered, ...change }), broken, 'vocabulary_cards_ranges');
  });

  it('fails loudly on a stored word that is not in the list', async () => {
    await forSome(notInTheList, async unknown => {
      const userId = await newUser();
      await cardFor(userId);
      await db.update(vocabularyCards).set({ options: [WORDS[0]!.word, unknown, 'y', 'z'] }).where(eq(vocabularyCards.userId, userId));
      await expect(cardFor(userId)).rejects.toThrow(`No word "${unknown}" in the vocabulary`);
    });
  });
});

describe('an answer', () => {
  it('is right for the word itself, and wrong for any other and for "I don’t know"', async () => {
    await forSome(fc.array(anyChoice, { minLength: 2, maxLength: 5 }), async choices => {
      const userId = await newUser();
      const seen = new Set<string>();
      for (const choice of choices) {
        const { id } = await cardFor(userId);
        const { word, options } = await stored(id);
        await answerCard(db, log, userId, id, choice);
        expect(await stored(id)).toMatchObject({ choice, isRight: options[choice] === word });
        seen.add(word);
      }
      expect(seen.size).toBe(choices.length);
    });
  });

  it('can be sent again but not changed', async () => {
    await forSome(fc.uniqueArray(anyChoice, { minLength: 2, maxLength: 2 }), async ([choice, other]) => {
      const userId = await newUser();
      const { id } = await cardFor(userId);
      await answerCard(db, log, userId, id, choice!);
      const row = await stored(id);
      await answerCard(db, log, userId, id, choice!);
      await expect(answerCard(db, log, userId, id, other!)).rejects.toMatchObject({ reason: 'already-answered' });
      expect(await stored(id)).toEqual(row);
    });
  });

  it('is refused when there is no such option', async () => {
    const userId = await newUser();
    const { id } = await cardFor(userId);
    await forSome(
      notWholeFrom(0, DONT_KNOW),
      async choice => {
        await expect(answerCard(db, log, userId, id, choice)).rejects.toMatchObject({ reason: 'no-such-option' });
        expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, cardId: id, reason: 'no-such-option', msg: 'Word request refused' });
      },
      20
    );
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
    const noSuchId = fc.oneof(notWholeFrom(1, 2 ** 31), fc.integer({ min: 2 ** 30, max: 2 ** 31 }));
    await forSome(
      fc.oneof(fc.constant([other, id] as const), fc.tuple(fc.constant(userId), noSuchId)),
      async ([who, card]) => {
        await expect(answerCard(db, log, who, card, 0)).rejects.toMatchObject({ reason: 'not-found' });
        await expect(cardResult(db, log, who, card)).rejects.toMatchObject({ reason: 'not-found' });
      },
      20
    );
    expect((await stored(id)).answeredAt).toBeNull();
  });
});

describe('the result of a card', () => {
  it('is refused before the answer, and then explains the words and tells when it was due again after that answer', async () => {
    await forSome(fc.array(anyChoice, { minLength: 1, maxLength: 4 }), async choices => {
      const userId = await newUser();
      const { word, part, meaning, example } = entryAt(0);
      const results = [];
      for (const choice of choices) {
        const { id } = await cardFor(userId);
        await expect(cardResult(db, log, userId, id)).rejects.toMatchObject({ reason: 'not-answered' });
        const { options } = await stored(id);
        await answerCard(db, log, userId, id, choice);
        const result = await cardResult(db, log, userId, id);
        const isRight = options[choice] === word;
        expect(result).toStrictEqual({ id, entry: { word, part, meaning, example }, options: options.map(option => ({ word: option, meaning: wordNamed(log, option).meaning })), answer: options.indexOf(word), choice, isRight, gapMs: result.gapMs });
        if (!isRight) expect(result.gapMs).toBe(5 * 60_000);
        else expect(result.gapMs).toBeGreaterThan(results.at(-1)?.gapMs ?? 5 * 60_000);
        results.push(result);
        // The word is due again, and no other one has been answered.
        await timePasses(userId, result.gapMs / 3_600_000);
      }
      for (const result of results) expect((await cardResult(db, log, userId, result.id)).gapMs).toBe(result.gapMs);
    });
  });
});

describe('what is done of the words since the session started', () => {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

  it('is the time of this user from then on, and there is more while new words are left', async () => {
    await forSome(
      fc.record({ before: fc.integer({ min: 0, max: 3 }), taken: fc.integer({ min: 0, max: 300_000 }), longAgo: fc.integer({ min: 2, max: 1000 }) }),
      async ({ before, taken, longAgo }) => {
        const [userId, other] = [await newUser(), await newUser()];
        const start = hoursAgo(1);
        expect(await wordsSince(db, log, userId, start)).toEqual({ ms: 0, isAnyLeft: true });
        for (let i = 0; i < before; i++) await answer(userId, true);
        await db.update(vocabularyCards).set({ answeredAt: hoursAgo(longAgo) }).where(eq(vocabularyCards.userId, userId));
        const { id } = await answer(userId, true);
        await db.update(vocabularyCards).set({ timeTakenMs: taken }).where(eq(vocabularyCards.id, id));
        expect(await wordsSince(db, log, userId, start)).toEqual({ ms: taken, isAnyLeft: true });
        expect(await wordsSince(db, log, other, start)).toEqual({ ms: 0, isAnyLeft: true });
      }
    );
  });

  it('leaves nothing once all words due at the start are answered, even when a missed one is due again', async () => {
    await forSome(
      fc.record({ passed: fc.integer({ min: 2, max: 100 }), again: fc.boolean() }),
      async ({ passed, again }) => {
        const userId = await newUser();
        await knowAllBut(userId, 1, 2);
        await answer(userId, false);
        // The missed word has been due since before the session started.
        await timePasses(userId, passed);
        expect(await wordsSince(db, log, userId, hoursAgo(1))).toMatchObject({ isAnyLeft: true });
        await answer(userId, again);
        expect(await wordsSince(db, log, userId, hoursAgo(1))).toMatchObject({ isAnyLeft: false });
        if (again) return;
        // Due once more, but only since after the start.
        await db.update(vocabularyCards).set({ answeredAt: hoursAgo(0.5) }).where(and(eq(vocabularyCards.userId, userId), eq(vocabularyCards.word, WORDS[0]!.word), sql`${vocabularyCards.answeredAt} > ${hoursAgo(1).toISOString()}::timestamptz`));
        expect((await cardFor(userId)).asksFor).toBe('meaning');
        expect(await wordsSince(db, log, userId, hoursAgo(1))).toMatchObject({ isAnyLeft: false });
        expect(await db.$count(vocabularyCards, and(eq(vocabularyCards.userId, userId), isNull(vocabularyCards.answeredAt)))).toBe(1);
      },
      3
    );
  });
});
