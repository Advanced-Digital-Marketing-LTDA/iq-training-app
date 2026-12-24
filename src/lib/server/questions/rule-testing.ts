import { type CardRule, type Choice, choicesCosting, type Condition, type Draft, NOTHING, placeAnswer, rulesOf, type Trait, upTo } from './question.js';
import { type Random, redrawUntil } from './random.js';

type Side = Condition['side'];
type Card = string | number;

const MOST_NOTS = 2;
const MOST_EXTRA_CARDS = 3;
const CARDS_PER_SIDE = 2;

/** Every face a card can show. Y is a vowel to some people, O and I look like numbers, and 50 is easily read as high. */
const FACES: Record<Side, readonly Card[]> = {
  letter: [...'ABCDEFGHJKLMNPQRSTUVWXZ'],
  number: Array.from({ length: 99 }, (_, i) => i + 1).filter(number => number !== 50)
};
const TRAITS: Record<Side, readonly Trait['trait'][]> = { letter: ['vowel', 'early'], number: ['even', 'high'] };
const HAS: Record<Trait['trait'], (face: Card) => boolean> = {
  vowel: face => 'AEU'.includes(String(face)),
  early: face => String(face) < 'N',
  even: face => Number(face) % 2 === 0,
  high: face => Number(face) > 50
};

interface FormChoice extends Choice {
  rules: readonly CardRule['form'][];
}
const FORMS: readonly FormChoice[] = [
  { rules: ['if-then'], cost: 1 },
  { rules: ['only-if'], cost: 2 },
  { rules: ['no-has'], cost: 2 },
  { rules: ['unless'], cost: 3 }
];
/** Whether a card that breaks the rule meets the first condition, and whether it meets the second. */
const BREAKS: Record<CardRule['form'], readonly [boolean, boolean]> = {
  'if-then': [true, false],
  'only-if': [true, false],
  'no-has': [true, true],
  unless: [false, false]
};
/** One of the conditions has two traits. */
const DOUBLE: Choice = { rules: ['double'], cost: 3 };

function meets(face: Card, { traits, join }: Condition): boolean {
  const isMet = ({ trait, not }: Trait) => HAS[trait](face) !== not;
  return join === 'and' ? traits.every(isMet) : traits.some(isMet);
}

/** Whether looking at any one trait alone gets a card wrong. */
const needsEveryTrait = (condition: Condition, shown: readonly Card[]) =>
  condition.traits.length === 1 || condition.traits.every(trait => shown.some(face => meets(face, { ...condition, traits: [trait] }) !== meets(face, condition)));

/** Two conditions, one about each side of a card, with "not" put in front of some of their traits. */
function drawConditions(random: Random, nots: number, isDouble: boolean): [Condition, Condition] {
  const sides = random.shuffle<Side>(['letter', 'number']);
  const long = isDouble ? random.pick(sides) : null;
  const drawn = sides.map(side => random.shuffle(TRAITS[side]).slice(0, side === long ? 2 : 1));
  const denied = new Set(random.shuffle(drawn.flat()).slice(0, nots));
  return sides.map((side, i): Condition => ({ side, traits: drawn[i]!.map(trait => ({ trait, not: denied.has(trait) })), join: side === long ? random.pick(['and', 'or']) : 'and' })) as [Condition, Condition];
}

export function drawRuleTesting(random: Random, level: number): Draft<'rule-testing'> {
  const plan = random.pick(choicesCosting<Choice>(level, [FORMS, upTo(MOST_NOTS, 'not'), [NOTHING, DOUBLE], upTo(MOST_EXTRA_CARDS, 'extra-card')]));
  const [{ rules: [form] }, nots, double, extra] = plan as [{ rules: [CardRule['form']] }, Choice, Choice, Choice];

  return redrawUntil(random, 'cards that test the rule', () => {
    const conditions = drawConditions(random, nots.cost, double === DOUBLE);
    // Every option has a card that meets a condition or one that doesn't, so each side shows both. A double condition takes one card more.
    const counts = conditions.map(({ traits }) => CARDS_PER_SIDE + traits.length - 1);
    for (let i = 0; i < extra.cost; i++) counts[random.int(0, 1)]! += 1;
    const shown = conditions.map((condition, i) => {
      const [met, unmet] = [true, false].map(wanted => FACES[condition.side].filter(face => meets(face, condition) === wanted)) as [Card[], Card[]];
      const others = Array.from({ length: counts[i]! - CARDS_PER_SIDE }, () => random.pick(random.pick([met, unmet])));
      return [random.pick(met), random.pick(unmet), ...others];
    }) as [Card[], Card[]];
    const cards = random.shuffle(shown.flat());
    if (new Set(cards).size < cards.length || !conditions.every((condition, i) => needsEveryTrait(condition, shown[i]!))) return null;

    /** The places of the cards that meet the first condition or not, and of those that meet the second or not. */
    const turning = (wanted: readonly [boolean, boolean]) =>
      cards.flatMap((face, place) => (conditions.some((condition, i) => shown[i]!.includes(face) && meets(face, condition) === wanted[i]) ? [place] : []));
    const [first, second] = BREAKS[form];
    const wrong = [turning([!first, second]), turning([first, !second]), turning([!first, !second])];
    const rule: CardRule = { form, first: conditions[0], second: conditions[1] };
    return { prompt: { rule, cards }, ...placeAnswer(random, turning([first, second]), wrong), rules: rulesOf(plan) };
  });
}
