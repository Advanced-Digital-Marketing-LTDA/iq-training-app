import { numbersNear, WRONG_NUMBERS } from './numbers.js';
import { type Draft, everyOther, placeAnswer } from './question.js';
import { type Random, redrawUntil } from './random.js';

/** Two wrong numbers can go below it when two series take turns. */
const MIN_TERM = 2;
const MAX_TERM = 999;
const SMALL_NUMBERS = Array.from({ length: 12 }, (_, i) => i + 1);
const INTERLEAVE = { rule: 'interleave', cost: 1 };

/** A way to read a list. */
interface SeriesReading {
  cost: number;
  /** How many numbers it takes to tell the rule apart from chance. */
  least: number;
  /** The next number if the rule explains the list, or null if it does not. */
  next(terms: readonly number[]): number | null;
}

/** A reading that series are drawn from. */
interface SeriesRule extends SeriesReading {
  rule: string;
  draw(random: Random, length: number): number[];
}

/** Builds a list by working out each number from the ones before it. */
function extend(start: readonly number[], length: number, following: (terms: readonly number[]) => number): number[] {
  const terms = [...start];
  while (terms.length < length) terms.push(following(terms));
  return terms;
}

const differences = (terms: readonly number[]) => terms.slice(1).map((term, i) => term - terms[i]!);
const drawSize = (random: Random, most: number) => random.pick([-1, 1]) * random.int(1, most);

const RULES: readonly SeriesRule[] = [
  {
    rule: 'add',
    cost: 1,
    least: 3,
    draw: (random, length) => {
      const step = drawSize(random, 12);
      return extend([random.int(1, 99)], length, terms => terms.at(-1)! + step);
    },
    next: terms => {
      const [step, ...rest] = differences(terms);
      return step !== 0 && rest.every(other => other === step) ? terms.at(-1)! + step! : null;
    }
  },
  {
    rule: 'multiply',
    cost: 2,
    least: 3,
    draw: (random, length) => {
      const factor = random.int(2, 3);
      const rising = extend([random.int(1, 40)], length, terms => terms.at(-1)! * factor);
      return random.pick([rising, rising.toReversed()]);
    },
    next: terms => {
      const [first, second] = [terms[0]!, terms[1]!];
      const holds = first !== second && differences(terms).every((_, i) => terms[i + 1]! * first === terms[i]! * second);
      return holds ? (terms.at(-1)! * second) / first : null;
    }
  },
  {
    // The step itself grows or shrinks by a fixed amount.
    rule: 'growing-step',
    cost: 3,
    least: 4,
    draw: (random, length) => {
      const [start, first, growth] = [random.int(1, 60), drawSize(random, 9), drawSize(random, 5)];
      return Array.from({ length }, (_, i) => start + i * first + ((i * (i - 1)) / 2) * growth);
    },
    next: terms => {
      const steps = differences(terms);
      const [growth, ...rest] = differences(steps);
      return growth !== 0 && rest.every(other => other === growth) ? terms.at(-1)! + steps.at(-1)! + growth! : null;
    }
  },
  {
    rule: 'sum-of-two',
    cost: 4,
    least: 4,
    // Two equal numbers at the start would look like adding the same number each time.
    draw: (random, length) => extend(random.shuffle(SMALL_NUMBERS).slice(0, 2), length, terms => terms.at(-1)! + terms.at(-2)!),
    next: terms => (terms.slice(2).every((term, i) => term === terms[i]! + terms[i + 1]!) ? terms.at(-1)! + terms.at(-2)! : null)
  },
  {
    rule: 'multiply-add',
    cost: 5,
    least: 4,
    draw: (random, length) => {
      const [factor, extra] = [random.int(2, 3), drawSize(random, 9)];
      return extend([random.int(1, 9)], length, terms => terms.at(-1)! * factor + extra);
    },
    next: terms => {
      // When each number is the last one times a factor plus a constant, the steps grow by that factor.
      const steps = differences(terms);
      const [first, second] = [steps[0]!, steps[1]!];
      const holds = first !== 0 && steps.slice(1).every((step, i) => step * first === steps[i]! * second);
      return holds ? terms.at(-1)! + (steps.at(-1)! * second) / first : null;
    }
  }
];

/** Each number is what is left when the last one is taken from the one before it. Never drawn, but a series that also reads this way must not have another answer. */
const DIFFERENCE_OF_TWO: SeriesReading = {
  cost: 4,
  least: 4,
  next: terms => (terms.slice(2).every((term, i) => term === terms[i]! - terms[i + 1]!) ? terms.at(-2)! - terms.at(-1)! : null)
};

interface Reading {
  cost: number;
  next: number[];
}

/** Every single rule that explains the list, with the next `count` numbers it gives. */
function readSingle(terms: readonly number[], count: number): Reading[] {
  return [...RULES, DIFFERENCE_OF_TWO].filter(({ least, next }) => terms.length >= least && next(terms) !== null).map(({ cost, next }) => ({
    cost,
    next: extend(terms, terms.length + count, soFar => next(soFar)!).slice(terms.length)
  }));
}

/** Every way to explain the list: as one series, or as two that take turns. */
function readings(terms: readonly number[], missing: number): Reading[] {
  const [firsts, seconds] = [0, 1].map(start => readSingle(everyOther(terms, start), 1));
  const turns = firsts!.flatMap(a => seconds!.map(b => ({ cost: INTERLEAVE.cost + a.cost + b.cost, next: [...a.next, ...b.next].slice(0, missing) })));
  return [...readSingle(terms, missing), ...turns];
}

export function drawNumberSeries(random: Random, level: number): Draft<'number-series'> {
  const singles = RULES.filter(({ cost }) => cost === level).map(rule => [rule]);
  const doubles = RULES.flatMap(a => RULES.filter(b => INTERLEAVE.cost + a.cost + b.cost === level).map(b => [a, b]));
  const used = random.pick([...singles, ...doubles]);
  const missing = used.length;
  const rules = [...(missing === 2 ? [INTERLEAVE] : []), ...used].map(({ rule }) => ({ rule }));
  const { terms, right } = redrawUntil(random, 'terms with one reading', () => {
    const lists = used.map(rule => rule.draw(random, missing === 2 ? 5 : 6));
    const all = lists[0]!.flatMap((_, i) => lists.map(list => list[i]!));
    if (all.some(term => term < MIN_TERM || term > MAX_TERM)) return null;
    const shown = all.slice(0, -missing);
    const answer = all.slice(-missing);
    if (missing === 1 && answer[0]! < WRONG_NUMBERS) return null;
    const found = readings(shown, missing);
    // A series that never changes has no reading at all.
    const sound = found.some(({ cost }) => cost === level) && found.every(({ cost, next }) => cost >= level && next.every((number, i) => number === answer[i]));
    return sound ? { terms: shown, right: answer } : null;
  });
  // Six options: five wrong numbers, or two values for one series with three for the other.
  const extras = missing === 2 ? random.shuffle([1, 2]) : [WRONG_NUMBERS];
  const choices = right.map((answer, i) => {
    const own = missing === 2 ? everyOther(terms, i) : terms;
    const repeated = 2 * own.at(-1)! - own.at(-2)!;
    return [answer, ...numbersNear(random, answer, [repeated], extras[i]!)];
  });
  const [, ...wrong] = choices.reduce<number[][]>((options, values) => options.flatMap(option => values.map(value => [...option, value])), [[]]);
  return { prompt: { terms, missing }, ...placeAnswer(random, right, wrong), rules };
}
