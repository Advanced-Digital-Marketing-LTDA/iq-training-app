import type { Logger } from 'pino';
import { createRandom, type Random, redrawUntil } from '../questions/random.js';

export type Relation = 'same' | 'opposite' | 'more' | 'less';
export type RelationalAnswer = Relation | 'unknown';

/** Says that the left word is the same as, the opposite of, more than or less than the right one. */
export interface Premise {
  left: string;
  relation: Relation;
  right: string;
}

export interface RelationalQuestion {
  premises: Premise[];
  /** What is the first of these to the second? */
  asked: [string, string];
  options: readonly RelationalAnswer[];
  /** The place of the right one in `options`, counted from 0. */
  answer: number;
}

export const MAX_RELATIONAL_LEVEL = 10;
const FLIPPED = { same: 'same', opposite: 'opposite', more: 'less', less: 'more' } as const satisfies Record<Relation, Relation>;
const KINDS = [
  ['same', 'opposite', 'unknown'],
  ['more', 'less', 'unknown']
] as const;

const CONSONANTS = [...'BDFGKLMNPRTVZ'];
const VOWELS = [...'AEIOU'];

/** Made-up words, so that nothing but the premises tells how they relate. */
function drawWords(random: Random, count: number): string[] {
  const words = new Set<string>();
  return redrawUntil(random, 'the words', () => {
    words.add(random.pick(CONSONANTS) + random.pick(VOWELS) + random.pick(CONSONANTS));
    return words.size === count ? [...words] : null;
  });
}

/** The relations along a chain whose ends relate as the answer says. */
function drawLinks(random: Random, count: number, answer: RelationalAnswer, [one, other]: readonly [Relation, Relation]): Relation[] {
  if (one === 'more') {
    if (answer !== 'unknown') return new Array<Relation>(count).fill(answer as Relation);
    // Without one direction throughout, the ends can lie either way.
    return redrawUntil(random, 'the directions', () => {
      const links = Array.from({ length: count }, () => random.pick([one, other]));
      return new Set(links).size === 2 ? links : null;
    });
  }
  const links = Array.from({ length: count - 1 }, () => random.pick([one, other]));
  const isOpposite = links.filter(link => link === 'opposite').length % 2 === 1;
  // For an unknown answer any last link will do, since the chain is cut.
  return [...links, isOpposite === (answer === 'opposite') ? 'same' : 'opposite'];
}

/** The question that a level and seed always give. */
export function relationalQuestion(logger: Logger, level: number, seed: number): RelationalQuestion {
  if (!Number.isInteger(level) || level < 1 || level > MAX_RELATIONAL_LEVEL) {
    const err = new RangeError(`No relational level ${level}`);
    logger.error({ questionLevel: level, seed, err }, 'Relational question could not be drawn');
    throw err;
  }
  const random = createRandom(`relational:${level}:${seed}`);
  const count = 2 + Math.floor((level - 1) / 2);
  const options = random.pick(KINDS);
  const answer = random.int(0, options.length - 1);
  // The last word is only for a chain that is cut in two.
  const words = drawWords(random, count + 2);
  const links = drawLinks(random, count, options[answer]!, [options[0], options[1]]);
  const cut = options[0] === 'same' && options[answer] === 'unknown' ? random.int(1, count - 1) : count;
  const nodes = (i: number): [string, string] => (i < cut ? [words[i]!, words[i + 1]!] : [words[i + 1]!, words[i + 2]!]);
  const chain = links.map((relation, i): Premise => {
    const [left, right] = nodes(i);
    return random.int(0, 1) === 0 ? { left, relation, right } : { left: right, relation: FLIPPED[relation], right: left };
  });
  const last = nodes(count - 1)[1];
  return { premises: level % 2 === 0 ? random.shuffle(chain) : chain, asked: [words[0]!, last], options, answer };
}
