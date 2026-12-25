import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { nBackRounds, users } from '../db/schema.js';
import { appConnection, untilWaiting } from '../testing/database.js';
import { FIRST_LEVEL, nBackRound, type Pressed } from './n-back.js';
import { finishRound, openRound, roundResult, type ShownRound } from './rounds.js';

const { pool, db, logs } = appConnection();
const log = logs.logger;
afterAll(() => pool.end());

async function newUser(): Promise<string> {
  const [user] = await db.insert(users).values({}).returning();
  return user!.id;
}

const open = (userId: string) => openRound(db, log, userId);
const finish = (userId: string, { id, seed }: ShownRound, pressed: Pressed) => finishRound(db, log, userId, id, seed, pressed);
const stored = async (id: number) => (await db.select().from(nBackRounds).where(eq(nBackRounds.id, id)))[0]!;
const matchesOf = ({ level, seed }: ShownRound) => nBackRound(log, level, seed).matches;
const NONE: Pressed = { place: [], letter: [] };

/** Plays the open round without a mistake, or without a press. */
async function play(userId: string, isPerfect: boolean) {
  const round = await open(userId);
  await finish(userId, round, isPerfect ? matchesOf(round) : NONE);
  return round.level;
}

describe('a round', () => {
  it('starts at 2-back, with the squares to show', async () => {
    const round = await open(await newUser());
    const { back, trials } = nBackRound(log, FIRST_LEVEL, round.seed);
    expect(back).toBe(2);
    expect(round).toStrictEqual({ id: round.id, seed: round.seed, level: FIRST_LEVEL, back, trials });
  });

  it('gets new trials each time it is shown before it is finished', async () => {
    const userId = await newUser();
    const [first, second] = [await open(userId), await open(userId)];
    expect(second.id).toBe(first.id);
    expect(second.trials).not.toEqual(first.trials);
    expect(await stored(first.id)).toMatchObject({ seed: second.seed, timesShown: 2 });
    await expect(finish(userId, first, NONE)).rejects.toMatchObject({ reason: 'round-replaced' });
    expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, roundId: first.id, msg: 'Exercise request refused' });
    expect((await stored(first.id)).answeredAt).toBeNull();
    await finish(userId, second, NONE);
    expect((await open(userId)).id).not.toBe(first.id);
  });

  it('takes its time from when it was last shown', async () => {
    const userId = await newUser();
    const round = await open(userId);
    await db.update(nBackRounds).set({ shownAt: new Date(Date.now() - 3_600_000) }).where(eq(nBackRounds.id, round.id));
    const again = await open(userId);
    await db.update(nBackRounds).set({ shownAt: new Date(Date.now() - 60_000) }).where(eq(nBackRounds.id, round.id));
    await finish(userId, again, NONE);
    const { timeTakenMs } = await stored(round.id);
    expect(timeTakenMs).toBeGreaterThanOrEqual(59_000);
    expect(timeTakenMs).toBeLessThan(90_000);
    await finish(userId, await open(userId), NONE);
    expect((await db.select().from(nBackRounds).where(eq(nBackRounds.userId, userId))).every(({ timeTakenMs }) => timeTakenMs! < 90_000)).toBe(true);
  });

  it('gets harder after good rounds and easier after bad ones, for each user alone', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const levels: number[] = [];
    for (const isPerfect of [true, true, false, false, false, false, true]) levels.push(await play(userId, isPerfect));
    expect(levels).toEqual([2, 3, 4, 3, 2, 1, 1]);
    expect((await open(userId)).level).toBe(2);
    expect(await play(other, true)).toBe(2);
  });

  it('tells what was found, missed and pressed for nothing, and what comes next', async () => {
    const userId = await newUser();
    const round = await open(userId);
    const matches = matchesOf(round);
    const free = round.trials.map((_, i) => i).filter(i => i >= round.back && !matches.letter.includes(i));
    await expect(roundResult(db, log, userId, round.id)).rejects.toMatchObject({ reason: 'not-finished' });
    const letter = [...matches.letter.slice(1), ...free.slice(0, 3)].toSorted((a, b) => a - b);
    await finish(userId, round, { place: matches.place, letter });
    expect(await roundResult(db, log, userId, round.id)).toEqual({ id: round.id, level: 2, back: 2, streams: { place: { matches: 6, missed: 0, extra: 0 }, letter: { matches: 6, missed: 1, extra: 3 } }, nextLevel: 2 });
    expect(await stored(round.id)).toMatchObject({ placePresses: matches.place, letterPresses: letter, placeMistakes: 0, letterMistakes: 4 });
    const next = await open(userId);
    await finish(userId, next, matchesOf(next));
    expect(await roundResult(db, log, userId, next.id)).toMatchObject({ nextLevel: 3 });
  });

  it('is finished once, though the same can be sent again', async () => {
    const userId = await newUser();
    const round = await open(userId);
    const pressed = { place: [2, 5], letter: [3] };
    await Promise.all([finish(userId, round, pressed), finish(userId, round, pressed)]);
    const before = await stored(round.id);
    for (const other of [{ place: [2], letter: [3] }, { place: [2, 6], letter: [3] }, { place: [2, 5], letter: [] }]) await expect(finish(userId, round, other)).rejects.toMatchObject({ reason: 'already-finished' });
    expect(await stored(round.id)).toEqual(before);
  });

  it('takes no presses that can’t be made', async () => {
    const userId = await newUser();
    const round = await open(userId);
    const last = round.trials.length - 1;
    for (const presses of [[1], [last + 1], [-1], [2.5], [Number.NaN], [5, 4], [5, 5]]) {
      for (const pressed of [{ ...NONE, place: presses }, { ...NONE, letter: presses }]) await expect(finish(userId, round, pressed)).rejects.toMatchObject({ reason: 'broken-round' });
    }
    await expect(finish(userId, { ...round, seed: Number.NaN }, NONE)).rejects.toMatchObject({ reason: 'broken-round' });
    expect((await stored(round.id)).answeredAt).toBeNull();
    await finish(userId, round, { place: [2, last], letter: [] });
  });

  it('is not there for another user, or under another number', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const round = await open(other);
    for (const id of [round.id, 0, Number.NaN, 1e300]) {
      await expect(finish(userId, { ...round, id }, NONE)).rejects.toMatchObject({ reason: 'no-round' });
      await expect(roundResult(db, log, userId, id)).rejects.toMatchObject({ reason: 'no-round' });
    }
    expect((await stored(round.id)).answeredAt).toBeNull();
  });

  it.each([
    ['one_open', {}],
    ['answer_whole', { answeredAt: new Date() }],
    ['answer_whole', { placePresses: [], letterPresses: [], placeMistakes: 0, letterMistakes: 0, timeTakenMs: 0 }],
    ['ranges', { level: 0 }],
    ['ranges', { level: 18 }],
    ['ranges', { seed: -1 }],
    ['ranges', { seed: 2 ** 32 }],
    ['ranges', { timesShown: 0 }],
    ['ranges', { placePresses: [], letterPresses: [], placeMistakes: -1, letterMistakes: 0, timeTakenMs: 0, answeredAt: new Date() }],
    ['ranges', { placePresses: [], letterPresses: [], placeMistakes: 0, letterMistakes: -1, timeTakenMs: 0, answeredAt: new Date() }],
    ['ranges', { placePresses: [], letterPresses: [], placeMistakes: 0, letterMistakes: 0, timeTakenMs: -1, answeredAt: new Date() }]
  ])('is never stored broken: %s, %o', async (constraint, broken) => {
    const userId = await newUser();
    if (constraint === 'one_open') await open(userId);
    await expect(db.insert(nBackRounds).values({ userId, level: 1, seed: 1, ...broken })).rejects.toMatchObject({ cause: { constraint: `n_back_rounds_${constraint}` } });
  });

  it('waits while another request of the same user goes on', async () => {
    const userId = await newUser();
    const { waiting } = await db.transaction(async tx => {
      await tx.select().from(users).where(eq(users.id, userId)).for('update');
      const waiting = open(userId);
      await untilWaiting(tx, '%from "users"%for update%');
      return { waiting };
    });
    expect((await waiting).level).toBe(FIRST_LEVEL);
  });
});
