import type { Logger } from 'pino';
import { createRandom, type Random, redrawUntil } from '../questions/random.js';

/** What to remember at the same time: where the square was, and the letter in it. */
export const STREAMS = ['place', 'letter'] as const;
export type Stream = (typeof STREAMS)[number];
type PerStream<T> = Record<Stream, T>;

/** How many places and letters there are. */
export const VALUES = 8;
export const MAX_LEVEL = 17;
export const FIRST_LEVEL = 2;
/** The trials after the first ones, which have nothing to match yet. */
const JUDGED = 20;
const MATCHES = 6;
const SHARED_MATCHES = 2;
/** The near misses of each stream, at the levels that have them. */
const LURES = 4;

export type Trial = PerStream<number>;
/** The places of trials in a round, counted from 0. */
export type Pressed = PerStream<number[]>;

export interface Round {
  back: number;
  trials: Trial[];
  /** The trials that are the same as the one `back` before. */
  matches: Pressed;
}

/** How many trials to go back at a level, and whether the same value also comes one trial too early or too late. */
export const loadAt = (level: number): { back: number; hasLures: boolean } => ({ back: Math.floor(level / 2) + 1, hasLures: level > 1 && level % 2 === 1 });

/** The level after a round with this many mistakes in each stream. */
export function levelAfterRound(level: number, mistakes: PerStream<number>): number {
  const most = Math.max(mistakes.place, mistakes.letter);
  if (most <= 3) return Math.min(level + 1, MAX_LEVEL);
  return most > 5 ? Math.max(level - 1, 1) : level;
}

/** The matches that were missed and the presses without a match. */
export function scoreRound(matches: Pressed, pressed: Pressed): PerStream<number> {
  const mistakesIn = (stream: Stream) => new Set(matches[stream]).symmetricDifference(new Set(pressed[stream])).size;
  return { place: mistakesIn('place'), letter: mistakesIn('letter') };
}

/** One stream with matches at exactly these trials, or null when a near miss has no value left to repeat. */
function drawValues(random: Random, back: number, matches: ReadonlySet<number>, lures: ReadonlySet<number>): number[] | null {
  const values: number[] = [];
  for (let i = 0; i < JUDGED + back; i++) {
    const match = values[i - back];
    const near = [values[i - back + 1], values[i - back - 1]].filter(value => value !== undefined && value !== match) as number[];
    if (matches.has(i)) values.push(match!);
    else if (lures.has(i)) {
      if (near.length === 0) return null;
      values.push(random.pick(near));
    } else values.push(random.pick(Array.from({ length: VALUES }, (_, value) => value).filter(value => value !== match && !near.includes(value))));
  }
  return values;
}

/** The round that a level and seed always give. */
export function nBackRound(logger: Logger, level: number, seed: number): Round {
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) {
    const err = new RangeError(`No n-back level ${level}`);
    logger.error({ questionLevel: level, seed, err }, 'N-back round could not be drawn');
    throw err;
  }
  const { back, hasLures } = loadAt(level);
  const random = createRandom(`n-back:${level}:${seed}`);
  const order = random.shuffle(Array.from({ length: JUDGED }, (_, i) => i + back));
  const own = MATCHES - SHARED_MATCHES;
  const shared = order.slice(0, SHARED_MATCHES);
  const matches = { place: [...shared, ...order.slice(SHARED_MATCHES, MATCHES)], letter: [...shared, ...order.slice(MATCHES, MATCHES + own)] };
  const draw = (stream: Stream): number[] => {
    const isMatch = new Set(matches[stream]);
    return redrawUntil(random, `the ${stream}s`, () => {
      const lures = hasLures ? random.shuffle(order.filter(i => !isMatch.has(i))).slice(0, LURES) : [];
      return drawValues(random, back, isMatch, new Set(lures));
    });
  };
  const [places, letters] = [draw('place'), draw('letter')];
  const inOrder = (trials: number[]) => trials.toSorted((a, b) => a - b);
  return { back, trials: places.map((place, i) => ({ place, letter: letters[i]! })), matches: { place: inOrder(matches.place), letter: inOrder(matches.letter) } };
}
