import { type Choice, choicesCosting, type Draft, placeAnswer, upTo } from './question.js';
import type { Random } from './random.js';
import groups from './word-groups.json' with { type: 'json' };

const TOGETHER = 4;

interface Group {
  common: string[];
  rare: string[];
}

/** Fields of meaning with their groups. No word fits two groups. The source is in docs/WORD-GROUPS.md. */
export const NOUN_FIELDS: Readonly<Record<string, Readonly<Record<string, Group>>>> = groups.nouns;
export const VERB_FIELDS: Readonly<Record<string, Readonly<Record<string, Group>>>> = groups.verbs;
/** The names of all groups and fields, which are the rules of this type. */
export const SHARED_NAMES = [NOUN_FIELDS, VERB_FIELDS].flatMap(fields => Object.entries(fields).flatMap(([name, field]) => [name, ...Object.keys(field)]));

interface Sets {
  /** The group or field that the four words belong to. */
  shared: string;
  /** Where each of the four words comes from. */
  together: Group[];
  odd: Group;
}

interface Closeness extends Choice {
  draw: (random: Random) => Sets;
}

/** A field and another of the same part of speech, so the form of a word says nothing. */
function twoFields(random: Random) {
  const all = [NOUN_FIELDS, VERB_FIELDS].flatMap(fields => Object.entries(fields).map(([name, field]) => ({ name, field, others: Object.values(fields).filter(other => other !== field) })));
  const { name, field, others } = random.pick(all);
  return { name, field: random.shuffle(Object.entries(field)), other: random.pick(Object.values(random.pick(others))) };
}

const fourOf = (group: Group) => new Array<Group>(TOGETHER).fill(group);

const CLOSENESS: readonly Closeness[] = [
  {
    rules: ['other-field'],
    cost: 1,
    draw: random => {
      const { field, other } = twoFields(random);
      const [shared, group] = field[0]!;
      return { shared, together: fourOf(group), odd: other };
    }
  },
  {
    rules: ['wide-group'],
    cost: 3,
    draw: random => {
      const { name, field, other } = twoFields(random);
      return { shared: name, together: Array.from({ length: TOGETHER }, (_, i) => field[i % field.length]![1]), odd: other };
    }
  },
  {
    rules: ['same-field'],
    cost: 5,
    draw: random => {
      const [[shared, group], [, odd]] = twoFields(random).field as [[string, Group], [string, Group]];
      return { shared, together: fourOf(group), odd };
    }
  }
];

const RARE = upTo(TOGETHER + 1, 'rare-word');

export function drawOddWordOut(random: Random, level: number): Draft<'odd-word-out'> {
  const plan = random.pick(choicesCosting<Choice>(level, [CLOSENESS, RARE]));
  const [closeness, { cost: rareWords }] = plan as [Closeness, Choice];
  const { shared, together, odd } = closeness.draw(random);
  const isRare = random.shuffle(Array.from({ length: TOGETHER + 1 }, (_, i) => i < rareWords));
  const taken = new Set<string>();
  const [right, ...others] = [odd, ...together].map((group, i) => {
    const word = random.pick(group[isRare[i] ? 'rare' : 'common'].filter(word => !taken.has(word)));
    taken.add(word);
    return word;
  }) as [string, ...string[]];
  const placed = placeAnswer(random, right, others);
  return { prompt: { words: placed.options }, ...placed, rules: [{ rule: shared }, ...plan.flatMap(({ rules }) => rules.map(rule => ({ rule })))] };
}
