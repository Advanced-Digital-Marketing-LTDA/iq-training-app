import { createHash } from 'node:crypto';

export interface Random {
  /** What the draws are fixed by, so an error can name the question. */
  readonly key: string;
  /** A whole number from min to max, both included. */
  int(min: number, max: number): number;
  pick<T>(items: readonly T[]): T;
  /** A shuffled copy. */
  shuffle<T>(items: readonly T[]): T[];
}

const WORDS_PER_BLOCK = 8;
const MAX_DRAWS = 10_000;

/** Random choices fixed by the key: 32-bit words from the SHA-256 of the key and a block number. */
export function createRandom(key: string): Random {
  let block = Buffer.alloc(0);
  let drawn = 0;
  const word = () => {
    const position = drawn % WORDS_PER_BLOCK;
    if (position === 0) block = createHash('sha256').update(`${key}:${drawn / WORDS_PER_BLOCK}`).digest();
    drawn += 1;
    return block.readUInt32BE(position * 4);
  };
  const int = (min: number, max: number) => {
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min) throw new RangeError(`No whole number from ${min} to ${max} for ${key}`);
    return min + Math.floor((word() / 2 ** 32) * (max - min + 1));
  };
  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) throw new RangeError(`Nothing to pick from for ${key}`);
    return items[int(0, items.length - 1)]!;
  };
  const shuffle = <T>(items: readonly T[]): T[] => {
    const left = [...items];
    return items.map(() => left.splice(int(0, left.length - 1), 1)[0]!);
  };
  return { key, int, pick, shuffle };
}

/** Draws until one is accepted (not null). Throws when none is, since a question that breaks its rules must never be shown. */
export function redrawUntil<T>(random: Random, what: string, draw: () => T | null): T {
  for (let draws = 0; draws < MAX_DRAWS; draws++) {
    const drawn = draw();
    if (drawn !== null) return drawn;
  }
  throw new Error(`Could not draw ${what} for ${random.key} in ${MAX_DRAWS} tries`);
}
