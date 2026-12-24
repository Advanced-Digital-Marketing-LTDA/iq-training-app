import { allEqual, type Attribute, drawPicture, type FigureRule, stepsOf, valuesOf, wrap } from './figure.js';
import type { Draft } from './question.js';
import type { Random } from './random.js';

const LENGTH = 7;
const positions = Array.from({ length: LENGTH }, (_, i) => i);

/** A rule that repeats the same few values in a fixed order. `order` says which value stands at each position. */
const repeating = (rule: string, cost: number, order: readonly number[]): FigureRule => ({
  rule,
  cost,
  attributes: ['shape', 'count', 'shade', 'angle'],
  draw: (random, attribute) => {
    const values = random.shuffle(valuesOf(attribute));
    return order.map(i => values[i]!);
  },
  holds: values => order.every((place, i) => values[i] === values[order.indexOf(place)])
});

const everyOther = (values: readonly number[], start: number) => values.filter((_, i) => i % 2 === start);
const drawStep = (random: Random) => random.pick([-3, -2, -1, 1, 2, 3]);
const drawLine = (random: Random, attribute: Attribute, distance: (position: number) => number) => {
  const start = random.pick(valuesOf(attribute));
  return positions.map(i => wrap(start + distance(i), attribute));
};

const RULES: readonly FigureRule[] = [
  repeating('alternate', 1, [0, 1, 0, 1, 0, 1, 0]),
  repeating('cycle', 2, [0, 1, 2, 0, 1, 2, 0]),
  repeating('pairs', 3, [0, 0, 1, 1, 0, 0, 1]),
  // The value moves by the same amount each time; for angles this is a rotation.
  {
    rule: 'step',
    cost: 2,
    attributes: ['count', 'angle'],
    draw: (random, attribute) => {
      const step = drawStep(random);
      return drawLine(random, attribute, i => i * step);
    },
    holds: (values, attribute) => allEqual(stepsOf(values, attribute))
  },
  // Each turn is bigger, or smaller, than the last by the same amount.
  {
    rule: 'accelerate',
    cost: 3,
    attributes: ['angle'],
    draw: (random, attribute) => {
      const [first, growth] = [drawStep(random), drawStep(random)];
      return drawLine(random, attribute, i => i * first + ((i * (i - 1)) / 2) * growth);
    },
    holds: (values, attribute) => allEqual(stepsOf(stepsOf(values, attribute), attribute))
  },
  // Every other figure follows a step rule of its own.
  {
    rule: 'interleave',
    cost: 4,
    attributes: ['count', 'angle'],
    draw: (random, attribute) => {
      const lines = [0, 1].map(() => {
        const step = drawStep(random);
        return drawLine(random, attribute, i => Math.floor(i / 2) * step);
      });
      return positions.map(i => lines[i % 2]![i]!);
    },
    holds: (values, attribute) => [0, 1].every(start => allEqual(stepsOf(everyOther(values, start), attribute)))
  }
];

export function drawFigureSequence(random: Random, level: number): Draft<'figure-sequence'> {
  return drawPicture(random, level, RULES, [], LENGTH, () => []);
}
