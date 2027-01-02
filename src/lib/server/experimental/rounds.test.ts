import { eq } from 'drizzle-orm';
import * as fc from 'fast-check';
import { afterAll, describe, expect, it } from 'vitest';
import { nBackRounds, users } from '../db/schema.js';
import { MAX_SEED } from '../questions/index.js';
import { forSome, notWholeFrom } from '../testing/arbitraries.js';
import { appConnection, partsOf, pastBounds, refusesEach, untilWaiting } from '../testing/database.js';
import { FIRST_LEVEL, levelAfterRound, MAX_LEVEL, nBackRound, type Pressed, type Stream, STREAMS } from './n-back.js';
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

const inOrder = (trials: number[]) => trials.toSorted((a, b) => a - b);
/** Some of the trials of a round that can be pressed. */
const somePresses = ({ back, trials }: ShownRound) => fc.subarray(trials.map((_, i) => i).filter(i => i >= back));
const anyPresses = (round: ShownRound) => fc.record({ place: somePresses(round), letter: somePresses(round) });
/** A number under which the user has no round. */
const noSuchId = fc.oneof(notWholeFrom(1, 2 ** 31), fc.integer({ min: 2 ** 30, max: 2 ** 31 }));
/** A round that could be stored. */
const row = (userId: string) => ({ userId, level: 1, seed: 1 });
const finished = { placePresses: [], letterPresses: [], placeMistakes: 0, letterMistakes: 0, timeTakenMs: 0, answeredAt: new Date() };

describe('a round', () => {
  it('starts at 2-back, with the squares to show', async () => {
    const round = await open(await newUser());
    const { back, trials } = nBackRound(log, FIRST_LEVEL, round.seed);
    expect(back).toBe(2);
    expect(round).toStrictEqual({ id: round.id, seed: round.seed, level: FIRST_LEVEL, back, trials });
  });

  it('gets new trials each time it is shown before it is finished', async () => {
    await forSome(fc.integer({ min: 2, max: 4 }), async shows => {
      const userId = await newUser();
      const shown = [await open(userId)];
      while (shown.length < shows) shown.push(await open(userId));
      const [first, last] = [shown[0]!, shown.at(-1)!];
      expect(new Set(shown.map(({ id }) => id)).size).toBe(1);
      expect(new Set(shown.map(({ trials }) => JSON.stringify(trials))).size).toBe(shows);
      expect(await stored(first.id)).toMatchObject({ seed: last.seed, timesShown: shows });
      for (const replaced of shown.slice(0, -1)) await expect(finish(userId, replaced, NONE)).rejects.toMatchObject({ reason: 'round-replaced' });
      expect(logs.lines().at(-1)).toMatchObject({ level: 40, userId, roundId: first.id, msg: 'Exercise request refused' });
      expect((await stored(first.id)).answeredAt).toBeNull();
      await finish(userId, last, NONE);
      expect((await open(userId)).id).not.toBe(first.id);
    });
  });

  it('takes its time from when it was last shown', async () => {
    await forSome(fc.record({ before: fc.integer({ min: 120, max: 100_000 }), since: fc.integer({ min: 1, max: 60 }) }), async ({ before, since }) => {
      const userId = await newUser();
      const round = await open(userId);
      const shownAgo = (seconds: number) => db.update(nBackRounds).set({ shownAt: new Date(Date.now() - seconds * 1000) }).where(eq(nBackRounds.id, round.id));
      await shownAgo(before);
      const again = await open(userId);
      await shownAgo(since);
      await finish(userId, again, NONE);
      const { timeTakenMs } = await stored(round.id);
      expect(timeTakenMs).toBeGreaterThanOrEqual((since - 1) * 1000);
      expect(timeTakenMs).toBeLessThan((since + 30) * 1000);
    });
  });

  it('gets harder after good rounds and easier after bad ones, for each user alone', async () => {
    await forSome(fc.array(fc.boolean(), { minLength: 2, maxLength: 7 }), async rounds => {
      const [userId, other] = [await newUser(), await newUser()];
      const levels: number[] = [];
      for (const isPerfect of [...rounds, true]) levels.push(await play(userId, isPerfect));
      expect(levels[0]).toBe(FIRST_LEVEL);
      for (const [i, isPerfect] of rounds.entries()) expect(levels[i + 1]).toBe(isPerfect ? levels[i]! + 1 : Math.max(levels[i]! - 1, 1));
      expect(await play(other, true)).toBe(FIRST_LEVEL);
    });
  });

  it('tells what was found, missed and pressed for nothing, and what comes next', async () => {
    await forSome(
      fc.record({ missed: fc.record({ place: fc.subarray([0, 1, 2, 3, 4, 5]), letter: fc.subarray([0, 1, 2, 3, 4, 5]) }), extra: fc.record({ place: fc.uniqueArray(fc.nat(100), { maxLength: 8 }), letter: fc.uniqueArray(fc.nat(100), { maxLength: 8 }) }) }),
      async ({ missed, extra }) => {
        const userId = await newUser();
        const round = await open(userId);
        const matches = matchesOf(round);
        await expect(roundResult(db, log, userId, round.id)).rejects.toMatchObject({ reason: 'not-finished' });
        const inStream = (stream: Stream) => {
          const free = round.trials.map((_, i) => i).filter(i => i >= round.back && !matches[stream].includes(i));
          const added = [...new Set(extra[stream].map(place => free[place % free.length]!))];
          const pressed = inOrder([...matches[stream].filter((_, i) => !missed[stream].includes(i)), ...added]);
          return { pressed, result: { matches: matches[stream].length, missed: missed[stream].length, extra: added.length } };
        };
        const [place, letter] = [inStream('place'), inStream('letter')];
        await finish(userId, round, { place: place.pressed, letter: letter.pressed });
        const mistakes = { place: place.result.missed + place.result.extra, letter: letter.result.missed + letter.result.extra };
        const nextLevel = levelAfterRound(round.level, mistakes);
        expect(await roundResult(db, log, userId, round.id)).toEqual({ id: round.id, level: round.level, back: round.back, streams: { place: place.result, letter: letter.result }, nextLevel });
        expect(await stored(round.id)).toMatchObject({ placePresses: place.pressed, letterPresses: letter.pressed, placeMistakes: mistakes.place, letterMistakes: mistakes.letter });
        expect((await open(userId)).level).toBe(nextLevel);
      },
      15
    );
  });

  it('is finished once, though the same can be sent again', async () => {
    await forSome(fc.tuple(fc.nat(), fc.nat(), fc.nat()), async ([seed, take, put]) => {
      const userId = await newUser();
      const round = await open(userId);
      const able = round.trials.map((_, i) => i).filter(i => i >= round.back);
      // Neither none nor all of the trials, so that one can be changed for another.
      const some = fc.subarray(able, { minLength: 1, maxLength: able.length - 1 });
      const [pressed] = (await fc.sample(fc.record({ place: some, letter: some }), { numRuns: 1, seed })) as [Pressed];
      await Promise.all([finish(userId, round, pressed), finish(userId, round, pressed)]);
      const before = await stored(round.id);
      for (const stream of STREAMS) {
        const own = pressed[stream];
        const free = able.filter(i => !own.includes(i));
        const [out, added] = [own[take % own.length]!, free[put % free.length]!];
        // One more, one fewer, and as many but not the same.
        for (const changed of [inOrder([...own, added]), own.filter(i => i !== out), inOrder([...own.filter(i => i !== out), added])]) {
          await expect(finish(userId, round, { ...pressed, [stream]: changed })).rejects.toMatchObject({ reason: 'already-finished' });
        }
      }
      expect(await stored(round.id)).toEqual(before);
    });
  });

  it('takes no presses that can’t be made', async () => {
    const userId = await newUser();
    const round = await open(userId);
    const last = round.trials.length - 1;
    const possible = fc.integer({ min: round.back, max: last });
    const impossible = fc.oneof(
      // A trial with nothing to match, after the last one, or no trial at all.
      notWholeFrom(round.back, last).map(trial => [trial]),
      // Out of order, or the same twice.
      fc.tuple(possible, possible).filter(([a, b]) => a >= b)
    );
    await forSome(
      fc.record({ presses: impossible, stream: fc.constantFrom(...STREAMS) }),
      async ({ presses, stream }) => {
        await expect(finish(userId, round, { ...NONE, [stream]: presses })).rejects.toMatchObject({ reason: 'broken-round' });
      },
      30
    );
    await expect(finish(userId, { ...round, seed: Number.NaN }, NONE)).rejects.toMatchObject({ reason: 'broken-round' });
    expect((await stored(round.id)).answeredAt).toBeNull();
    await finish(userId, round, { place: [round.back, last], letter: [] });
  });

  it('is not there for another user, or under another number', async () => {
    const [userId, other] = [await newUser(), await newUser()];
    const theirs = await open(other);
    await forSome(
      fc.oneof(fc.constant(theirs.id), noSuchId),
      async id => {
        await expect(finish(userId, { ...theirs, id }, NONE)).rejects.toMatchObject({ reason: 'no-round' });
        await expect(roundResult(db, log, userId, id)).rejects.toMatchObject({ reason: 'no-round' });
      },
      20
    );
    expect((await stored(theirs.id)).answeredAt).toBeNull();
  });

  it('is open only once for a user', async () => {
    const userId = await newUser();
    await open(userId);
    await refusesEach(change => db.insert(nBackRounds).values({ ...row(userId), ...change }), [fc.record({ level: fc.integer({ min: 1, max: MAX_LEVEL }) })], 'n_back_rounds_one_open');
  });

  it('keeps a finished round whole', async () => {
    const userId = await newUser();
    await refusesEach(change => db.insert(nBackRounds).values({ ...row(userId), ...change }), partsOf(finished), 'n_back_rounds_answer_whole');
  });

  it('is never stored out of range', async () => {
    const userId = await newUser();
    const ways = [...pastBounds('level', 1, MAX_LEVEL), ...pastBounds('seed', 0, MAX_SEED), ...pastBounds('timesShown', 1), ...pastBounds('placeMistakes', 0), ...pastBounds('letterMistakes', 0), ...pastBounds('timeTakenMs', 0)];
    await refusesEach(change => db.insert(nBackRounds).values({ ...row(userId), ...finished, ...change }), ways, 'n_back_rounds_ranges');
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
