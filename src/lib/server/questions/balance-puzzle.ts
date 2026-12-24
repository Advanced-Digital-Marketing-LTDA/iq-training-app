import { numbersNear, WRONG_NUMBERS } from './numbers.js';
import { type Draft, placeAnswer, plansCosting, type Scale } from './question.js';
import { type Random, redrawUntil } from './random.js';

const MOST_SCALES = 4;
const MOST_ON_A_SIDE = 6;
const MAX_WEIGHT = 30;

/** Each scale introduces one symbol, weighed against symbols that are already known. */
interface ScaleRule {
  rule: string;
  cost: number;
  /** How many of the new symbol stand alone on its side, and how many stand on both sides. */
  copies(random: Random): { alone: number; both: number };
}

const RULES: readonly ScaleRule[] = [
  { rule: 'swap', cost: 1, copies: () => ({ alone: 1, both: 0 }) },
  // Several of the new symbol share the weight.
  { rule: 'share', cost: 2, copies: random => ({ alone: random.int(2, 3), both: 0 }) },
  // The new symbol is on both sides and has to be taken off each first.
  { rule: 'cancel', cost: 3, copies: random => ({ alone: random.int(1, 3), both: random.int(1, 2) }) }
];

const repeat = (symbol: number, times: number) => new Array<number>(times).fill(symbol);

/** Weights by symbol, the unit first, and the scales that fix them; null when a weight is not whole, repeats or is too big. */
function drawScales(random: Random, plan: readonly ScaleRule[], symbols: readonly number[]): { scales: Scale[]; weights: number[] } | null {
  const weights = [1];
  const scales: Scale[] = [];
  for (const { copies } of plan) {
    const { alone, both } = copies(random);
    // The newest known symbol is always there, so no scale can be skipped.
    const bag = [weights.length - 1, ...Array.from({ length: random.int(1, MOST_ON_A_SIDE - 1 - both) }, () => random.int(0, weights.length - 1))];
    const weight = bag.reduce((sum, i) => sum + weights[i]!, 0) / alone;
    if (!Number.isInteger(weight) || weights.includes(weight) || weight > MAX_WEIGHT) return null;
    const symbol = symbols[weights.length]!;
    const sides = random.shuffle([repeat(symbol, alone + both), random.shuffle([...repeat(symbol, both), ...bag.map(i => symbols[i]!)])]);
    scales.push({ left: sides[0]!, right: sides[1]! });
    weights.push(weight);
  }
  return { scales, weights };
}

export function drawBalancePuzzle(random: Random, level: number): Draft<'balance-puzzle'> {
  const plan = random.pick(plansCosting(level, RULES, MOST_SCALES));
  const symbols = random.shuffle(Array.from({ length: plan.length + 1 }, (_, i) => i));
  const { scales, weight, times } = redrawUntil(random, 'scales with whole weights', () => {
    const drawn = drawScales(random, plan, symbols);
    const copies = random.int(1, 2);
    if (drawn === null) return null;
    const last = drawn.weights.at(-1)!;
    return copies * last < WRONG_NUMBERS ? null : { scales: drawn.scales, weight: last, times: copies };
  });
  const right = times * weight;
  // Forgetting to double, or doubling when only one is asked for.
  const mistakes = [(3 - times) * weight];
  return {
    prompt: { scales: random.shuffle(scales), weigh: repeat(symbols.at(-1)!, times), unit: symbols[0]! },
    ...placeAnswer(random, right, numbersNear(random, right, mistakes, WRONG_NUMBERS)),
    rules: plan.map(({ rule }) => ({ rule }))
  };
}
