import { type Draft, placeAnswer, type RuleUse } from './question.js';
import { type Random, redrawUntil } from './random.js';

/**
 * A figure is `count` copies of a shape, each with the same shade and turned by `angle` eighths of a circle, with marks around them.
 * `shape` numbers five shapes that look different at every one of the eight angles. `marks` is a bit for each of six places a mark can be.
 */
export type Attribute = 'shape' | 'count' | 'shade' | 'angle' | 'marks';
export type Figure = Record<Attribute, number>;

export const TURNS = 8;
/** The values each attribute can take under a rule. A figure in a question with no rule about marks has none (0). */
const DOMAINS: Record<Attribute, readonly [min: number, max: number]> = { shape: [0, 4], count: [1, 9], shade: [0, 4], angle: [0, TURNS - 1], marks: [1, 63] };
const ATTRIBUTES = Object.keys(DOMAINS) as Attribute[];
const MOST_RULES = 3;

export function valuesOf(attribute: Attribute): number[] {
  const [min, max] = DOMAINS[attribute];
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

/** The difference between neighbours, which wraps at a full circle for angles. */
export function stepsOf(values: readonly number[], attribute: Attribute): number[] {
  return values.slice(1).map((value, i) => wrap(value - values[i]!, attribute));
}

/** Brings an angle back into one circle; other values stay as they are. */
export function wrap(value: number, attribute: Attribute): number {
  return attribute === 'angle' ? ((value % TURNS) + TURNS) % TURNS : value;
}

/** A step of one to three, forwards or back. */
export const drawStep = (random: Random): number => random.pick([-1, 1]) * random.int(1, 3);

export const allEqual = (values: readonly unknown[]): boolean => new Set(values).size === 1;

/** How one attribute changes over a picture. */
export interface FigureRule {
  rule: string;
  cost: number;
  attributes: readonly Attribute[];
  /** The attribute's value in every figure of the picture, the missing one last. */
  draw(random: Random, attribute: Attribute): number[];
  /** Whether a finished picture follows the rule. */
  holds(values: readonly number[], attribute: Attribute): boolean;
}

/** A way a person could explain a picture, whether or not one is ever drawn from it. */
export type Reading = Pick<FigureRule, 'cost' | 'attributes' | 'holds'>;

type Assignment = Partial<Record<Attribute, FigureRule>>;

/** Every choice of rules for up to three attributes whose costs add up to the level. */
function assignmentsCosting(level: number, rules: readonly FigureRule[]): Assignment[] {
  const assign = (left: number, attributes: readonly Attribute[], most: number): Assignment[] => {
    if (left === 0) return [{}];
    const [attribute, ...rest] = attributes;
    if (attribute === undefined || most === 0) return [];
    const ruled = rules
      .filter(rule => rule.attributes.includes(attribute) && rule.cost <= left)
      .flatMap(rule => assign(left - rule.cost, rest, most - 1).map(others => ({ [attribute]: rule, ...others })));
    return [...assign(left, rest, most), ...ruled];
  };
  return assign(level, ATTRIBUTES, MOST_RULES);
}

/** Draws an attribute until every reading that explains the shown figures gives the same last value and none is simpler than the one drawn. */
function drawValues(random: Random, rule: FigureRule, attribute: Attribute, readings: readonly Reading[]): number[] {
  const domain = valuesOf(attribute);
  const possible = readings.filter(({ attributes }) => attributes.includes(attribute));
  return redrawUntil(random, `${attribute} by the ${rule.rule} rule`, () => {
    const values = rule.draw(random, attribute);
    if (!values.every(value => domain.includes(value))) return null;
    const shown = values.slice(0, -1);
    const sound = domain.every(value => {
      const costs = possible.filter(({ holds }) => holds([...shown, value], attribute)).map(({ cost }) => cost);
      return value === values.at(-1) ? Math.min(...costs) === rule.cost : costs.length === 0;
    });
    return sound ? values : null;
  });
}

/** The value and `extra` others (1 or 3) to offer beside it. */
function alternatives(random: Random, attribute: Attribute, value: number, extra: number, mistakes: readonly number[]): number[] {
  if (attribute !== 'marks') return [value, ...random.shuffle(valuesOf(attribute).filter(other => other !== value)).slice(0, extra)];
  // Four values that differ from one another in the same ways, so the answer is not the one closest to the rest.
  return redrawUntil(random, 'marks to offer', () => {
    const tempting = mistakes.filter(mistake => mistake !== value && mistake !== 0);
    const change = tempting.length > 0 ? value ^ random.pick(tempting) : 1 << random.int(0, 5);
    const other = 1 << random.int(0, 5);
    const offered = extra === 1 ? [value, value ^ change] : [value, value ^ change, value ^ other, value ^ change ^ other];
    return offered.includes(0) || change === other ? null : offered;
  });
}

/** Eight options in which each value of an attribute appears equally often, so comparing the options says nothing about the answer. */
function wrongFigures(random: Random, right: Figure, ruled: readonly Attribute[], mistakes: readonly number[]): Figure[] {
  const unruled = ATTRIBUTES.filter(attribute => !ruled.includes(attribute) && attribute !== 'marks');
  const varied = ruled.length === 1 ? [...ruled, random.pick(unruled)] : random.shuffle(ruled);
  const extras = varied.length === 2 ? [3, 1] : [1, 1, 1];
  const all = varied.reduce<Figure[]>(
    (figures, attribute, i) => {
      const values = alternatives(random, attribute, right[attribute], extras[i]!, mistakes);
      return values.flatMap(value => figures.map(figure => ({ ...figure, [attribute]: value })));
    },
    [right]
  );
  // The first figure keeps the right value of every attribute.
  return all.slice(1);
}

/** A picture whose last figure is missing. `alsoRead` lists readings that are never drawn but must not give another answer. `marksMistakes` lists the marks a wrong way of combining would give. */
export function drawPicture<T extends 'grid-puzzle' | 'figure-sequence'>(
  random: Random,
  level: number,
  rules: readonly FigureRule[],
  alsoRead: readonly Reading[],
  length: number,
  marksMistakes: (marks: readonly number[]) => number[]
): Draft<T> {
  const assignment = random.pick(assignmentsCosting(level, rules));
  // An attribute that never changes takes no rule to explain.
  const readings = [{ cost: 0, attributes: ATTRIBUTES, holds: allEqual }, ...rules, ...alsoRead];
  const used: RuleUse[] = [];
  const columns = ATTRIBUTES.map(attribute => {
    const rule = assignment[attribute];
    if (rule) {
      used.push({ rule: rule.rule, attribute });
      return drawValues(random, rule, attribute, readings);
    }
    return new Array<number>(length).fill(attribute === 'marks' ? 0 : random.pick(valuesOf(attribute)));
  });
  const figures = Array.from({ length }, (_, i) => Object.fromEntries(ATTRIBUTES.map((attribute, a) => [attribute, columns[a]![i]!])) as Figure);
  const right = figures.pop()!;
  const wrong = wrongFigures(random, right, used.map(({ attribute }) => attribute!), marksMistakes(figures.map(({ marks }) => marks)));
  return { prompt: { figures }, ...placeAnswer(random, right, wrong), rules: used };
}
