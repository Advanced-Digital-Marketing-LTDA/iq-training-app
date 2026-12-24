import { type Attribute, type Figure, TURNS, valuesOf } from './figure.js';
import type { Draft } from './question.js';
import { type Random, redrawUntil } from './random.js';

const FIGURES = 5;
const MOST_MARKS = 6;
/** Angles are drawn apart from the rules, so that they never set a figure apart. */
type Feature = Exclude<Attribute, 'angle'>;
const FEATURES: readonly Feature[] = ['shape', 'count', 'shade', 'marks'];
/** One value for each figure; for marks, how many there are. */
type Values = Record<Feature, number[]>;

interface OddRule {
  rule: string;
  cost: number;
  /** The features the rule can use together. */
  features: readonly (readonly Feature[])[];
  /** Values that follow the rule everywhere but at the odd figure. */
  draw(random: Random, features: readonly Feature[], odd: number): Partial<Values>;
  /** The figures this rule would call odd. */
  finds(values: Values): number[];
}

const each = (value: (i: number) => number) => Array.from({ length: FIGURES }, (_, i) => value(i));
const numbersOf = (feature: Feature) => (feature === 'marks' ? Array.from({ length: MOST_MARKS }, (_, i) => i + 1) : valuesOf(feature));

function groups(values: readonly unknown[]): number[][] {
  return [...Map.groupBy(values.keys(), i => values[i]).values()];
}

/** The figure whose value appears once, when every other value repeats. */
function loner(values: readonly unknown[]): number[] {
  const single = groups(values).filter(group => group.length === 1);
  return single.length === 1 ? single[0]! : [];
}

/** The figure that differs, when all the others agree. */
function exception(values: readonly unknown[]): number[] {
  return groups(values).length === 2 ? loner(values) : [];
}

const together = (values: Values, combine: (count: number, marks: number) => unknown) => values.count.map((count, i) => combine(count, values.marks[i]!));

const COMPARISONS: readonly ((count: number, marks: number) => unknown)[] = [(count, marks) => count === marks, (count, marks) => count > marks, (count, marks) => count < marks, (count, marks) => count - marks];

const PAIRS: readonly (readonly Feature[])[] = FEATURES.flatMap((a, i) => FEATURES.slice(i + 1).map(b => [a, b]));

const RULES: readonly OddRule[] = [
  // Four figures share a value.
  {
    rule: 'same',
    cost: 1,
    features: FEATURES.map(feature => [feature]),
    draw: (random, [feature], odd) => {
      const [usual, other] = random.shuffle(numbersOf(feature!));
      return { [feature!]: each(i => (i === odd ? other! : usual!)) };
    },
    finds: values => FEATURES.flatMap(feature => loner(values[feature]))
  },
  // Four figures have an even number of something and one an odd number, or the other way round.
  {
    rule: 'parity',
    cost: 3,
    features: [['count'], ['marks']],
    draw: (random, [feature], odd) => {
      const usual = random.int(0, 1);
      return { [feature!]: each(i => random.pick(numbersOf(feature!).filter(value => (value % 2 === usual) !== (i === odd)))) };
    },
    finds: values => [values.count, values.marks].flatMap(numbers => exception(numbers.map(value => value % 2)))
  },
  // Two features go together, and one figure mixes them up.
  {
    rule: 'paired',
    cost: 4,
    features: PAIRS,
    draw: (random, features, odd) => {
      const sides = random.shuffle([0, 0, 1, 1]);
      sides.splice(odd, 0, random.int(0, 1));
      const [first, second] = features.map(feature => random.shuffle(numbersOf(feature)));
      return { [features[0]!]: each(i => first![sides[i]!]!), [features[1]!]: each(i => second![i === odd ? 1 - sides[i]! : sides[i]!]!) };
    },
    finds: values => PAIRS.flatMap(([a, b]) => loner(values[a!].map((value, i) => `${value},${values[b!][i]}`)))
  },
  // Four figures have as many marks as shapes. Someone comparing the two would also notice more, fewer, or a fixed difference.
  {
    rule: 'matches',
    cost: 5,
    features: [['count', 'marks']],
    draw: (random, _features, odd) => {
      const marks = each(() => random.pick(numbersOf('marks')));
      return { marks, count: marks.map((mark, i) => (i === odd ? random.pick(numbersOf('count').filter(value => value !== mark)) : mark)) };
    },
    finds: values => COMPARISONS.flatMap(compare => exception(together(values, compare)))
  },
  // Shapes and marks add up to the same number in four figures.
  {
    rule: 'total',
    cost: 8,
    features: [['count', 'marks']],
    draw: (random, _features, odd) => {
      const total = random.int(MOST_MARKS + 1, MOST_MARKS + 3);
      const marks = each(() => random.pick(numbersOf('marks')));
      return { marks, count: marks.map((mark, i) => (i === odd ? random.pick(numbersOf('count').filter(value => value !== total - mark)) : total - mark)) };
    },
    // Someone adding them up would also notice whether the total is even.
    finds: values => [...exception(together(values, (count, marks) => count + marks)), ...exception(together(values, (count, marks) => (count + marks) % 2))]
  }
];

/** Three figures with one value and two with another, so the feature varies without setting one apart. */
function drawDecoy(random: Random, feature: Feature): number[] {
  const [three, two] = random.shuffle(numbersOf(feature));
  return random.shuffle([three!, three!, three!, two!, two!]);
}

/** The level is the rule's cost plus one for every other feature that varies and has to be ruled out. */
export function drawOddOneOut(random: Random, level: number): Draft<'odd-one-out'> {
  const choices = RULES.flatMap(rule => rule.features.map(features => ({ rule, features }))).filter(
    ({ rule, features }) => rule.cost <= level && level - rule.cost <= FEATURES.length - features.length
  );
  const { rule, features } = random.pick(choices);
  const others = random.shuffle(FEATURES.filter(feature => !features.includes(feature)));
  const { odd, values } = redrawUntil(random, `an odd one out by the ${rule.rule} rule`, () => {
    const position = random.int(0, FIGURES - 1);
    const drawn = { ...rule.draw(random, features, position) } as Values;
    others.forEach((feature, i) => {
      const constant = random.pick(numbersOf(feature));
      drawn[feature] = i < level - rule.cost ? drawDecoy(random, feature) : each(() => constant);
    });
    const readings = RULES.flatMap(({ cost, finds }) => finds(drawn).map(found => ({ cost, found })));
    const sound = readings.every(({ cost, found }) => found === position && cost >= rule.cost);
    return sound ? { odd: position, values: drawn } : null;
  });
  const angles = redrawUntil(random, 'angles that set no figure apart', () => {
    const drawn = random.shuffle(Array.from({ length: TURNS }, (_, i) => i)).slice(0, FIGURES);
    // Even angles stand upright or lie flat, and odd ones slant.
    return exception(drawn.map(angle => angle % 2)).length === 0 ? drawn : null;
  });
  // Marks fill their places in order, so figures with as many marks look alike.
  const figures = each(i => i).map((i): Figure => ({ shape: values.shape[i]!, count: values.count[i]!, shade: values.shade[i]!, angle: angles[i]!, marks: 2 ** values.marks[i]! - 1 }));
  return { prompt: { figures }, options: figures, answer: odd, rules: [{ rule: rule.rule }] };
}
