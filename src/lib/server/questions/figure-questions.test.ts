import { describe, expect, it } from 'vitest';
import type { Attribute, Figure } from './figure.js';
import { checkQuestion, practiceQuestion } from '../testing/questions.js';
import { MAX_LEVEL, MIN_LEVEL } from './index.js';

// These tests solve each question their own way, from completed grids and lines, and share no rule code with the app.
const attributes: Attribute[] = ['shape', 'count', 'shade', 'angle', 'marks'];
const SEEDS = 60;
type Holds = (values: number[], attribute: Attribute) => boolean;
interface Spec { cost: number; holds: Holds }

const levels = Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => MIN_LEVEL + i);
const distinct = (values: unknown[]) => new Set(values).size;
const turn = (value: number) => ((value % 8) + 8) % 8;
/** The steps between neighbours; turns wrap at a full circle. */
const steps = (values: number[], attribute: Attribute) => values.slice(1).map((value, i) => (attribute === 'angle' ? turn(value - values[i]!) : value - values[i]!));
const evenSteps = (values: number[], attribute: Attribute) => distinct(steps(values, attribute)) === 1;

const rows = (v: number[]) => [v.slice(0, 3), v.slice(3, 6), v.slice(6, 9)];
const columns = (v: number[]) => [0, 1, 2].map(i => [v[i]!, v[i + 3]!, v[i + 6]!]);
const eitherWay = (holds: (lines: number[][], attribute: Attribute) => boolean): Holds => (v, attribute) => holds(rows(v), attribute) || holds(columns(v), attribute);
const combines = (combine: (a: number, b: number) => number): Holds =>
  eitherWay((lines, attribute) => attribute === 'marks' && lines.every(([a, b, c]) => combine(a!, b!) === c));

const gridRules: Record<string, Spec> = {
  same: { cost: 0, holds: v => distinct(v) === 1 },
  shared: { cost: 1, holds: eitherWay(lines => lines.every(line => distinct(line) === 1)) },
  step: {
    cost: 2,
    holds: eitherWay((lines, attribute) => ['count', 'shade', 'angle'].includes(attribute) && distinct(lines.flatMap(line => steps(line, attribute))) === 1)
  },
  'each-once': { cost: 3, holds: v => distinct(v) === 3 && [...rows(v), ...columns(v)].every(line => distinct(line) === 3) },
  add: { cost: 3, holds: combines((a, b) => a | b) },
  overlap: { cost: 4, holds: combines((a, b) => a & b) },
  cancel: { cost: 5, holds: combines((a, b) => a ^ b) },
  // Never drawn on purpose, but a person could read a grid in these ways.
  repeat: { cost: 1, holds: eitherWay(lines => [0, 1].some(place => lines.every(line => line[2] === line[place]))) },
  subtract: { cost: 3, holds: (v, attribute) => combines((a, b) => a & ~b)(v, attribute) || combines((a, b) => b & ~a)(v, attribute) },
  arithmetic: { cost: 3, holds: eitherWay((lines, attribute) => attribute === 'count' && [0, 1, 2].some(whole => lines.every(line => 2 * line[whole]! === line[0]! + line[1]! + line[2]!))) }
};

const lineRules: Record<string, Spec> = {
  same: { cost: 0, holds: v => distinct(v) === 1 },
  alternate: { cost: 1, holds: v => v.every((value, i) => value === v[i % 2]) },
  step: { cost: 2, holds: (v, attribute) => ['count', 'angle'].includes(attribute) && evenSteps(v, attribute) },
  cycle: { cost: 2, holds: v => v.every((value, i) => value === v[i % 3]) },
  pairs: { cost: 3, holds: ([a, b, c, d, e, f, g]) => a === b && c === d && a === e && e === f && c === g },
  accelerate: { cost: 3, holds: (v, attribute) => attribute === 'angle' && evenSteps(steps(v, attribute), attribute) },
  interleave: {
    cost: 4,
    holds: (v, attribute) => ['count', 'angle'].includes(attribute) && [0, 1].every(start => evenSteps(v.filter((_, i) => i % 2 === start), attribute))
  }
};

/** The cheapest rule that explains one attribute of a completed picture, or undefined when none does. */
function cheapest(specs: Record<string, Spec>, values: number[], attribute: Attribute) {
  return Object.entries(specs)
    .filter(([, spec]) => spec.holds(values, attribute))
    .sort(([, a], [, b]) => a.cost - b.cost)[0];
}

const solvable = [
  { type: 'grid-puzzle', specs: gridRules, ask: practiceQuestion, shown: 8 },
  { type: 'figure-sequence', specs: lineRules, ask: checkQuestion, shown: 6 }
];

describe.each(solvable)('$type', ({ type, specs, ask, shown }) => {
  function draw(level: number, seed: number) {
    const question = ask(type, level, seed);
    if (question.type !== 'grid-puzzle' && question.type !== 'figure-sequence') throw new Error(`Got a ${question.type} question`);
    return question;
  }

  it.each(levels)('has exactly one option that completes every rule at level %i', level => {
    // Seed 249 once drew counts where both a steady step and adding up fitted, 281 marks where the third picture was also
    // the second one, and 337 marks that could also be taken away from each other.
    for (const seed of [...Array(SEEDS).keys(), 249, 281, 337]) {
      const { prompt, options, answer } = draw(level, seed);
      expect(prompt.figures).toHaveLength(shown);
      const right = options.flatMap((option, i) =>
        attributes.every(attribute => cheapest(specs, [...prompt.figures, option].map(figure => figure[attribute]), attribute)) ? [i] : []
      );
      expect(right, `level ${level} seed ${seed}`).toEqual([answer]);
    }
  });

  it.each(levels)('names the simplest rules that explain it, and they add up to level %i', level => {
    for (let seed = 0; seed < SEEDS; seed++) {
      const { prompt, options, answer, rules } = draw(level, seed);
      let total = 0;
      for (const attribute of attributes) {
        const [, spec] = cheapest(specs, [...prompt.figures, options[answer]!].map(figure => figure[attribute]), attribute)!;
        const named = rules.find(rule => rule.attribute === attribute);
        expect(specs[named?.rule ?? 'same']!.cost, `level ${level} seed ${seed} ${attribute}`).toBe(spec.cost);
        expect(specs[named?.rule ?? 'same']!.holds([...prompt.figures, options[answer]!].map(figure => figure[attribute]), attribute)).toBe(true);
        total += spec.cost;
      }
      expect(total).toBe(level);
      expect(rules.length).toBeLessThanOrEqual(3);
    }
  });

  it('uses every rule', () => {
    const used = new Set(levels.flatMap(level => Array.from({ length: SEEDS }, (_, seed) => draw(level, seed).rules.map(({ rule }) => rule)).flat()));
    expect([...used].sort()).toEqual(Object.keys(specs).filter(rule => !['same', 'repeat', 'subtract', 'arithmetic'].includes(rule)).sort());
  });

  it('offers eight options that give nothing away: each value of a feature appears equally often', () => {
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { options, rules } = draw(level, seed);
        expect(options).toHaveLength(8);
        for (const attribute of attributes) {
          const counts = new Map<number, number>();
          for (const option of options) counts.set(option[attribute], (counts.get(option[attribute]) ?? 0) + 1);
          expect(distinct([...counts.values()]), `level ${level} seed ${seed} ${attribute}`).toBe(1);
          if (rules.some(rule => rule.attribute === attribute)) expect(counts.size).toBeGreaterThan(1);
        }
      }
    }
  });

  it('only draws figures that can be shown', () => {
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt, options, rules } = draw(level, seed);
        const marked = rules.some(({ attribute }) => attribute === 'marks');
        for (const figure of [...prompt.figures, ...options]) expectDrawable(figure, marked);
      }
    }
  });
});

function expectDrawable({ shape, count, shade, angle, marks }: Figure, marked: boolean) {
  for (const [value, min, max] of [[shape, 0, 4], [count, 1, 9], [shade, 0, 4], [angle, 0, 7], [marks, marked ? 1 : 0, marked ? 63 : 0]] as const) {
    expect(Number.isInteger(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(min);
    expect(value).toBeLessThanOrEqual(max);
  }
}

describe('figure steps', () => {
  const sizes = [-3, -2, -1, 1, 2, 3];
  const signed = (value: number) => (value > 3 ? value - 8 : value);
  const collect = (type: 'grid-puzzle' | 'figure-sequence', rule: string, level: number, read: (values: number[]) => number[]) => {
    const seen = new Set<number>();
    for (let seed = 0; seed < 1500; seed++) {
      const question = type === 'grid-puzzle' ? practiceQuestion(type, level, seed) : checkQuestion(type, level, seed);
      if (question.type !== type) throw new Error(`Got a ${question.type} question`);
      if (!question.rules.some(use => use.rule === rule && use.attribute === 'angle')) continue;
      for (const value of read(steps(question.prompt.figures.map(({ angle }) => angle), 'angle'))) seen.add(signed(value));
    }
    return [...seen].sort((a, b) => a - b);
  };

  it('turn by every size, both ways', () => {
    expect(collect('figure-sequence', 'step', 2, turns => turns)).toEqual(sizes);
    // Along the rows, or down the columns when the first two neighbours in a row differ from the next two.
    expect(collect('grid-puzzle', 'step', 2, turns => (turns[0] === turns[1] && turns[3] === turns[4] ? [turns[0]!] : []))).toEqual(sizes);
  });

  it('speed up and slow down by every size', () => {
    expect(collect('figure-sequence', 'accelerate', 3, turns => [turn(turns[1]! - turns[0]!)])).toEqual(sizes);
    expect(collect('figure-sequence', 'accelerate', 3, turns => [turns[0]!])).toEqual(expect.arrayContaining(sizes));
  });

  it('take turns between lines that move by every size', () => {
    expect(collect('figure-sequence', 'interleave', 4, turns => [turn(turns[0]! + turns[1]!), turn(turns[1]! + turns[2]!)])).toEqual(sizes);
  });
});

describe('grid-puzzle combining rules', () => {
  it('offer the picture another way of combining would give, when it differs from the answer', () => {
    let seen = 0;
    for (let seed = 0; seed < 1500; seed++) {
      const { prompt, options, answer, rules } = practiceQuestion('grid-puzzle', 5, seed) as Extract<ReturnType<typeof practiceQuestion>, { type: 'grid-puzzle' }>;
      if (!rules.some(({ rule }) => rule === 'cancel')) continue;
      const marks = prompt.figures.map(figure => figure.marks);
      const lines = [[marks[6]!, marks[7]!], [marks[2]!, marks[5]!]];
      const mistakes = lines.flatMap(([a, b]) => [a! | b!, a! & b!, a! ^ b!]).filter(value => value !== options[answer]!.marks);
      expect(options.some(option => mistakes.includes(option.marks))).toBe(true);
      seen++;
    }
    expect(seen).toBeGreaterThan(10);
  });
});

describe('odd-one-out', () => {
  const pairs = [['shape', 'count'], ['shape', 'shade'], ['shape', 'marks'], ['count', 'shade'], ['count', 'marks'], ['shade', 'marks']] as const;
  const sizeOf = (marks: number) => marks.toString(2).replaceAll('0', '').length;
  /** The one place where a value appears once while every other value appears again. */
  const loner = (values: string[]) => {
    const once = values.flatMap((value, i) => (values.filter(other => other === value).length === 1 ? [i] : []));
    return once.length === 1 ? once : [];
  };
  /** The one figure whose value differs when the other four agree. */
  const exception = (values: unknown[]) => values.flatMap((_, i) => (distinct(values.filter((_, j) => j !== i)) === 1 && distinct(values) === 2 ? [i] : []));
  const readings: Record<string, { cost: number; odd: (figures: Figure[]) => number[] }> = {
    same: { cost: 1, odd: figures => (['shape', 'count', 'shade', 'marks'] as const).flatMap(attribute => loner(figures.map(figure => String(figure[attribute])))) },
    parity: { cost: 3, odd: figures => [exception(figures.map(({ count }) => count % 2)), exception(figures.map(({ marks }) => sizeOf(marks) % 2))].flat() },
    paired: { cost: 4, odd: figures => pairs.flatMap(([a, b]) => loner(figures.map(figure => `${figure[a]},${figure[b]}`))) },
    matches: {
      cost: 5,
      odd: figures =>
        [(a: number, b: number) => a === b, (a: number, b: number) => a > b, (a: number, b: number) => a < b, (a: number, b: number) => a - b].flatMap(compare =>
          exception(figures.map(({ count, marks }) => compare(count, sizeOf(marks))))
        )
    },
    total: { cost: 8, odd: figures => [exception(figures.map(({ count, marks }) => count + sizeOf(marks))), exception(figures.map(({ count, marks }) => (count + sizeOf(marks)) % 2))].flat() }
  };
  function draw(level: number, seed: number) {
    const question = checkQuestion('odd-one-out', level, seed);
    if (question.type !== 'odd-one-out') throw new Error(`Got a ${question.type} question`);
    return question;
  }

  it.each(levels)('has one odd figure whichever way it is read, and names the simplest reading, at level %i', level => {
    for (let seed = 0; seed < SEEDS; seed++) {
      const { options, answer, rules } = draw(level, seed);
      const found = Object.entries(readings).flatMap(([name, { cost, odd }]) => odd(options).map(i => ({ name, cost, i })));
      expect(new Set(found.map(({ i }) => i)), `level ${level} seed ${seed}`).toEqual(new Set([answer]));
      expect(rules.map(({ rule }) => readings[rule]!.cost)).toEqual([Math.min(...found.map(({ cost }) => cost))]);
      expect(found.map(({ name }) => name)).toContain(rules[0]!.rule);
    }
  });

  it('adds one level for each other feature that varies', () => {
    const ruled: Record<string, number> = { same: 1, parity: 1, paired: 2, matches: 2, total: 2 };
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { options, rules } = draw(level, seed);
        const varied = (['shape', 'count', 'shade', 'marks'] as const).filter(attribute => distinct(options.map(figure => figure[attribute])) > 1).length;
        const { rule } = rules[0]!;
        expect(readings[rule]!.cost + varied - ruled[rule]!, `level ${level} seed ${seed} ${rule}`).toBe(level);
      }
    }
  });

  it('uses every rule, and shows five figures that can be drawn, each turned a different way', () => {
    const used = new Set<string>();
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { options, rules } = draw(level, seed);
        used.add(rules[0]!.rule);
        expect(distinct(options.map(({ angle }) => angle))).toBe(5);
        // Nor is one figure upright while the others stand on a slant, or the other way round.
        expect(exception(options.map(({ angle }) => angle % 2)), `level ${level} seed ${seed}`).toEqual([]);
        for (const figure of options) expectDrawable(figure, true);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(readings).sort());
  });
});
