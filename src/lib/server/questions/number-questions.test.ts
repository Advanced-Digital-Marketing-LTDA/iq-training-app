import { describe, expect, it } from 'vitest';
import { checkQuestion, practiceQuestion } from '../testing/questions.js';
import { MAX_LEVEL, MIN_LEVEL, type Question, type QuestionType } from './index.js';

// These tests solve each question by trying every small number, and share no rule code with the app.
const SEEDS = 60;
const levels = Array.from({ length: MAX_LEVEL - MIN_LEVEL + 1 }, (_, i) => MIN_LEVEL + i);
const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

function draw<T extends QuestionType>(type: T, level: number, seed: number) {
  const question = type === 'number-series' || type === 'number-grid' ? practiceQuestion(type, level, seed) : checkQuestion(type, level, seed);
  if (question.type !== type) throw new Error(`Got a ${question.type} question`);
  return question as Extract<Question, { type: T }>;
}

function everyQuestion<T extends QuestionType>(type: T, visit: (question: ReturnType<typeof draw<T>>, name: string) => void) {
  for (const level of levels) for (let seed = 0; seed < SEEDS; seed++) visit(draw(type, level, seed), `${type} level ${level} seed ${seed}`);
}

const share = (answers: boolean[]) => answers.filter(Boolean).length / answers.length;

describe('number-series', () => {
  const costs: Record<string, number> = { add: 1, multiply: 2, 'growing-step': 3, 'sum-of-two': 4, 'multiply-add': 5, interleave: 1 };
  /** Seen by a person, though never drawn on purpose. */
  const unintended: Record<string, number> = { 'difference-of-two': 4 };
  const nearly = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  /** Next number under each rule that explains the whole list; `least` is how many numbers it takes to show the rule. */
  const next: Record<string, { least: number; of: (v: number[]) => number[] }> = {
    add: { least: 3, of: v => range(-99, 99).filter(d => d !== 0 && v.every((x, i) => i === 0 || x === v[i - 1]! + d)).map(d => v.at(-1)! + d) },
    multiply: { least: 3, of: v => [1 / 3, 1 / 2, 2, 3].filter(r => v.every((x, i) => i === 0 || nearly(x, v[i - 1]! * r))).map(r => v.at(-1)! * r) },
    'growing-step': { least: 4, of: v => range(-20, 20).filter(g => g !== 0 && v.every((x, i) => i < 2 || x - v[i - 1]! === v[i - 1]! - v[i - 2]! + g)).map(g => 2 * v.at(-1)! - v.at(-2)! + g) },
    'sum-of-two': { least: 4, of: v => (v.every((x, i) => i < 2 || x === v[i - 1]! + v[i - 2]!) ? [v.at(-1)! + v.at(-2)!] : []) },
    'difference-of-two': { least: 4, of: v => (v.every((x, i) => i < 2 || x === v[i - 2]! - v[i - 1]!) ? [v.at(-2)! - v.at(-1)!] : []) },
    'multiply-add': { least: 4, of: v => [2, 3].flatMap(r => range(-9, 9).filter(c => c !== 0 && v.every((x, i) => i === 0 || x === v[i - 1]! * r + c)).map(c => v.at(-1)! * r + c)) }
  };
  const explain = (v: number[]) => Object.entries(next).flatMap(([rule, { least, of }]) => (v.length >= least ? of(v).map(value => ({ rules: [rule], cost: ({ ...costs, ...unintended })[rule]!, value })) : []));
  /** Every way to read the list, as one series or as two taking turns, with what comes next. */
  function readings(terms: number[], missing: number) {
    const one = explain(terms).map(({ rules, cost, value }) => {
      const after = explain([...terms, value]).find(reading => reading.rules[0] === rules[0])!.value;
      return { rules, cost, next: [value, after].slice(0, missing) };
    });
    const [evens, odds] = [0, 1].map(start => explain(terms.filter((_, i) => i % 2 === start)));
    const two = evens!.flatMap(a => odds!.map(b => ({ rules: ['interleave', ...a.rules, ...b.rules], cost: 1 + a.cost + b.cost, next: [a.value, b.value].slice(0, missing) })));
    return [...one, ...two];
  }

  it.each(levels)('has one next number whichever rule is found, and names the simplest, at level %i', level => {
    // At level 3, seeds 2494 and 2695 once paired two series that together make one simple series.
    // Seeds 521 and 583 at level 5, 49 at level 8 and 48 at level 10 once drew a series that never changed.
    // Seed 567 at level 9 once also read as each number being the gap between the two before it.
    for (const seed of [...Array(SEEDS).keys(), 521, 567, 583, 2494, 2695]) {
      const { prompt, options, answer, rules } = draw('number-series', level, seed);
      const found = readings(prompt.terms, prompt.missing);
      expect(new Set(found.map(reading => reading.next.map(value => value.toFixed(6)).join())), `level ${level} seed ${seed}`).toEqual(new Set([options[answer]!.map(value => value.toFixed(6)).join()]));
      expect(found.map(reading => reading.rules)).toContainEqual(rules.map(({ rule }) => rule));
      expect(Math.min(...found.map(({ cost }) => cost))).toBe(level);
      expect(rules.reduce((sum, { rule }) => sum + costs[rule]!, 0)).toBe(level);
    }
  });

  it('asks for both next numbers when two series take turns, so both rules are needed', () => {
    everyQuestion('number-series', ({ prompt, options, rules }, name) => {
      const two = rules[0]!.rule === 'interleave';
      expect([prompt.terms.length, prompt.missing], name).toEqual(two ? [8, 2] : [5, 1]);
      expect(options).toHaveLength(6);
      for (const option of options) expect(option).toHaveLength(prompt.missing);
      if (two) for (const i of [0, 1]) for (const [value] of options.map(option => [option[i]!])) expect(options.filter(option => option[i] === value).length).toBeGreaterThan(1);
    });
  });

  it('never starts a sum of the two before with a repeat, which looks like adding the same number each time', () => {
    for (const level of levels) {
      for (let seed = 0; seed < 300; seed++) {
        const { prompt, rules } = draw('number-series', level, seed);
        const series = rules.length === 1 ? [prompt.terms] : [0, 1].map(start => prompt.terms.filter((_, i) => i % 2 === start));
        rules.slice(-series.length).forEach(({ rule }, i) => {
          if (rule === 'sum-of-two') expect(series[i]![0], `level ${level} seed ${seed}`).not.toBe(series[i]![1]);
        });
      }
    }
  });

  it('uses every rule and keeps to whole numbers from 0 to 999', () => {
    const used = new Set<string>();
    everyQuestion('number-series', ({ prompt, options, answer, rules }, name) => {
      for (const { rule } of rules) used.add(rule);
      for (const value of [...prompt.terms, ...options[answer]!]) expect(Number.isInteger(value) && value >= 1 && value <= 999, name).toBe(true);
      for (const value of options.flat()) expect(Number.isInteger(value) && value >= 0, name).toBe(true);
    });
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
  });

  it('usually offers the number that repeating the last step would give, when that is wrong', () => {
    const offered: boolean[] = [];
    everyQuestion('number-series', ({ prompt, options, answer }) => {
      const repeated = 2 * prompt.terms.at(-1)! - prompt.terms.at(-2)!;
      if (prompt.missing === 1 && repeated >= 0 && repeated !== options[answer]![0]) offered.push(options.some(([value]) => value === repeated));
    });
    expect(share(offered)).toBeGreaterThan(0.7);
  });
});

describe('number-grid', () => {
  const costs: Record<string, number> = { step: 1, sum: 2, difference: 3, product: 4, weighted: 7, 'then-add': 3, 'then-multiply': 6 };
  /** What a person could see in a grid though it is never drawn on purpose. */
  const unintended: Record<string, number> = { evenly: 1, larger: 2, smaller: 2, divide: 4, 'one-plus': 1, 'one-times': 2, 'one-total': 3, 'one-product': 4, squared: 4, total: 3, 'one-times-plus': 5 };
  type Line = [number, number, number];
  const first: Record<string, (a: number, b: number) => number> = { sum: (a, b) => a + b, difference: (a, b) => Math.abs(a - b), product: (a, b) => a * b };
  const evenly = (a: number, b: number) => (b > 0 && a % b === 0 ? a / b : Number.NaN);
  const operations: [string, (a: number, b: number) => number][] = [
    ...Object.entries(first),
    ['difference', (a, b) => a - b],
    ['difference', (a, b) => b - a],
    ['larger', Math.max],
    ['smaller', Math.min],
    ['divide', evenly],
    ['divide', (a, b) => evenly(b, a)]
  ];
  const timesFrom = (from: number, to: number) => (from !== 0 ? to / from : to === 0 ? null : Number.NaN);
  const whether = (fits: boolean) => (fits ? 0 : Number.NaN);
  /**
   * Every rule in the family, as an amount that has to be the same in every line. A line the rule
   * can't explain gives NaN, and one that any amount explains gives null.
   */
  const family: { rules: string[]; amount: (line: Line) => number | null }[] = [
    { rules: ['step'], amount: ([a, b, c]) => (a !== b && b - a === c - b ? b - a : Number.NaN) },
    { rules: ['evenly'], amount: ([a, b, c]) => whether(b - a === c - b) },
    ...operations.flatMap(([rule, of]) => [
      { rules: [rule], amount: ([a, b, c]: Line) => whether(c === of(a, b)) },
      { rules: [rule, 'then-add'], amount: ([a, b, c]: Line) => c - of(a, b) },
      { rules: [rule, 'then-multiply'], amount: ([a, b, c]: Line) => timesFrom(of(a, b), c) }
    ]),
    // The third number depends on only one of the others.
    ...[0, 1].flatMap(place => [
      { rules: ['one-plus'], amount: (line: Line) => line[2] - line[place]! },
      { rules: ['one-total'], amount: (line: Line) => line[2] + line[place]! },
      { rules: ['one-product'], amount: (line: Line) => line[2] * line[place]! },
      { rules: ['squared'], amount: (line: Line) => whether(line[2] === line[place]! ** 2) },
      { rules: ['one-times'], amount: (line: Line) => timesFrom(line[place]!, line[2]) },
      ...[2, 3, 4].map(factor => ({ rules: ['one-times-plus'], amount: (line: Line) => line[2] - factor * line[place]! }))
    ]),
    { rules: ['total'], amount: ([a, b, c]) => a + b + c },
    ...[[1, 2], [2, 1], [1, 3], [3, 1]].map(([p, q]) => ({ rules: ['weighted'], amount: ([a, b, c]: Line) => whether(c === p! * a + q! * b) }))
  ];
  function agree(amounts: (number | null)[]) {
    const known = amounts.filter(amount => amount !== null);
    return known.length > 0 && known.every(amount => Math.abs(amount - known[0]!) < 1e-9);
  }
  const costOf = (rules: string[]) => rules.reduce((sum, rule) => sum + ({ ...costs, ...unintended })[rule]!, 0);
  const linesOf = (v: number[]): Line[] => [0, 3, 6].map(i => [v[i]!, v[i + 1]!, v[i + 2]!]);
  const turned = (v: number[]) => [0, 3, 6, 1, 4, 7, 2, 5, 8].map(i => v[i]!);
  /** Every rule that explains the finished grid, read across or down. */
  const readings = (v: number[]) => family.filter(({ amount }) => [v, turned(v)].some(cells => agree(linesOf(cells).map(amount)))).map(({ rules }) => rules);

  /** For each rule that fits both finished rows or columns, a test of the number that would complete the last one. */
  function finished(v: number[]) {
    return [v, turned(v)].flatMap(cells => {
      const [one, two, [a, b]] = linesOf(cells) as [Line, Line, Line];
      return family.filter(({ amount }) => agree([amount(one), amount(two)])).map(({ amount }) => (value: number) => agree([amount(one), amount(two), amount([a, b, value])]));
    });
  }

  it.each(levels)('has exactly one option that fits any rule, and names the simplest, at level %i', level => {
    // Seeds 275, 435 and 750 once drew grids that also worked as the gap between two numbers, 818, 1477 and 1491 ones
    // where each line had even steps of its own, 644 one where every line had the same total, 12 and 950 ones
    // where the third number was the second plus a constant, and 12 and 98 ones where it was twice the second plus a constant.
    // At levels 2 to 6, seeds 16, 77, 516 and 5 once also gave the larger, the average, half the gap and the smaller of two numbers,
    // 27 and 201 ones that added more than 9, and 45 and 129 ones where two numbers in every line had the same total.
    // Seed 105 at level 3 once had two numbers that multiply to the same amount in every line, and 235 at level 4 a number squared.
    for (const seed of [...Array(SEEDS).keys(), 77, 98, 105, 129, 201, 235, 275, 435, 516, 644, 750, 818, 950, 1477, 1491]) {
      const { prompt, options, answer, rules } = draw('number-grid', level, seed);
      expect(prompt.cells).toHaveLength(8);
      expect(options).toHaveLength(6);
      // Only rules that fit the two finished lines can fit a whole grid, so the others are left out of the search.
      const possible = finished(prompt.cells);
      const right = range(-2000, 2000).filter(value => possible.some(fits => fits(value)));
      expect(right, `level ${level} seed ${seed}`).toEqual([options[answer]]);
      const found = readings([...prompt.cells, options[answer]!]);
      expect(found).toContainEqual(rules.map(({ rule }) => rule));
      expect(Math.min(...found.map(costOf))).toBe(level);
      expect(costOf(rules.map(({ rule }) => rule))).toBe(level);
    }
  }, 60_000);

  it('uses every rule, across and down, and keeps to whole numbers from 0', () => {
    const used = new Set<string>();
    let downOnly = 0;
    everyQuestion('number-grid', ({ prompt, options, answer, rules }, name) => {
      for (const { rule } of rules) used.add(rule);
      const v = [...prompt.cells, options[answer]!];
      if (rules[0]!.rule === 'step' && v[1]! - v[0]! !== v[2]! - v[1]!) downOnly++;
      for (const value of [...prompt.cells, ...options]) expect(Number.isInteger(value) && value >= 0, name).toBe(true);
    });
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
    expect(downOnly).toBeGreaterThan(30);
  });

  it('draws every size of step, added number, factor and weight', () => {
    const seen: Record<string, number[]> = { step: [], 'then-add': [], 'then-multiply': [], weighted: [] };
    for (const level of [1, 5, 7, 8]) {
      for (let seed = 0; seed < 1500; seed++) {
        const { prompt, options, answer, rules } = draw('number-grid', level, seed);
        const v = [...prompt.cells, options[answer]!];
        const own = family.filter(({ rules: names, amount }) => names.join() === rules.map(({ rule }) => rule).join() && agree(linesOf(v).map(amount)));
        if (own.length !== 1) continue;
        const [a, b, c] = v as Line;
        const kind = rules.at(-1)!.rule;
        const base = first[rules[0]!.rule]?.(a, b) ?? 0;
        seen[kind]?.push({ step: b - a, 'then-add': c - base, 'then-multiply': c / base, weighted: (c - a - b) / (c - 2 * a - b === 0 || c - 3 * a - b === 0 ? a : -b) }[kind]!);
      }
    }
    const sizes = (all: number[], least = 1) => [...new Set(all)].filter(value => all.filter(other => other === value).length >= least).sort((a, b) => a - b);
    expect(sizes(seen.step!)).toEqual([...range(-12, -1), ...range(1, 12)]);
    expect(sizes(seen['then-add']!)).toEqual([...range(-9, -1), ...range(1, 9)]);
    // A factor seen only a few times comes from a grid that was drawn downwards and happens to read across too.
    expect(sizes(seen['then-multiply']!, 10)).toEqual([2, 3, 4]);
    expect(sizes(seen.weighted!)).toEqual([-2, -1, 1, 2]);
  });

  it('usually offers the number that forgetting to add at the end would give', () => {
    const offered: boolean[] = [];
    everyQuestion('number-grid', ({ prompt, options, answer, rules }, name) => {
      if (rules[1]?.rule !== 'then-add') return;
      const of = first[rules[0]!.rule]!;
      const v = [...prompt.cells, options[answer]!];
      const own = rules.map(({ rule }) => rule).join();
      const directions = [v, turned(v)].filter(cells => family.some(({ rules: names, amount }) => names.join() === own && agree(linesOf(cells).map(amount))));
      expect(directions.length, name).toBeGreaterThan(0);
      offered.push(directions.some(cells => options.includes(of(cells[6]!, cells[7]!))));
    });
    expect(share(offered)).toBeGreaterThan(0.7);
  });
});

describe('number options', () => {
  const single = (options: (number | number[])[]) => options.flat();
  it.each([
    ...[1, 2, 4].map(level => ({ type: 'number-series' as const, level })),
    ...levels.map(level => ({ type: 'number-grid' as const, level })),
    ...levels.map(level => ({ type: 'balance-puzzle' as const, level }))
  ])('put the answer at every rank by size about equally often: $type level $level', ({ type, level }) => {
    const ranks = [0, 0, 0, 0, 0, 0];
    for (let seed = 0; seed < 600; seed++) {
      const { options, answer } = draw(type, level, seed);
      const values = single(options);
      if (values.length === 6) ranks[values.filter(value => value < values[answer]!).length]! += 1;
    }
    const total = ranks.reduce((sum, count) => sum + count, 0);
    expect(total).toBeGreaterThan(100);
    for (const count of ranks) {
      expect(count / total, ranks.join()).toBeGreaterThan(0.1);
      expect(count / total, ranks.join()).toBeLessThan(0.24);
    }
  });
});

describe('number options that lie close together or far apart', () => {
  it.each(['number-grid', 'balance-puzzle'] as const)('do not show whether the answer is at an end: %s', type => {
    let right = 0;
    const SAMPLE = 300;
    for (const level of levels) {
      for (let seed = 0; seed < SAMPLE; seed++) {
        const { options, answer } = draw(type, level, seed);
        const sorted = options.toSorted((a, b) => a - b);
        const close = sorted[5]! - sorted[0]! <= Math.max(7, sorted[3]! / 5);
        const picked = close ? [sorted[0], sorted[5]] : sorted.slice(1, 5);
        if (picked.includes(options[answer])) right += 1 / picked.length;
      }
    }
    expect(right / (SAMPLE * levels.length)).toBeLessThan(0.21);
  });
});

describe('number options that are multiples of each other', () => {
  it.each([...levels.map(level => ({ type: 'number-grid' as const, level })), ...levels.map(level => ({ type: 'balance-puzzle' as const, level }))])(
    'do not point to the answer: $type level $level',
    ({ type, level }) => {
      const SAMPLE = 600;
      let multiples = 0;
      let halves = 0;
      for (let seed = 0; seed < SAMPLE; seed++) {
        const { options, answer } = draw(type, level, seed);
        const chance = (picked: number[]) => (picked.includes(options[answer]!) ? 1 / picked.length : 0);
        const candidates = (fits: (a: number, b: number) => boolean) => {
          const picked = options.filter(option => options.some(other => other !== option && fits(option, other)));
          return picked.length > 0 ? picked : options;
        };
        multiples += chance(candidates((a, b) => b > 0 && [2, 3, 4].includes(a / b)));
        halves += chance(candidates((a, b) => a * 2 === b));
      }
      expect(multiples / SAMPLE).toBeLessThan(0.27);
      expect(halves / SAMPLE).toBeLessThan(0.27);
    }
  );
});

describe('balance-puzzle', () => {
  const costs: Record<string, number> = { swap: 1, share: 2, cancel: 3 };
  type Scale = { left: number[]; right: number[] };
  /** Every total the asked side could have, in units, over all whole weights up to `heaviest` that keep every scale level. Stops once it has `enough`. With `tryAll` it works no weight out from a scale. */
  function totals(scales: Scale[], ask: number[], unit: number, { heaviest = 40, enough = Number.POSITIVE_INFINITY, tryAll = false } = {}): Set<number> {
    const weights = new Map([[unit, 1]]);
    const found = new Set<number>();
    const weigh = (side: number[]) => side.reduce((sum, symbol) => sum + weights.get(symbol)!, 0);
    const known = (side: number[]) => side.every(symbol => weights.has(symbol));
    const all = Array.from({ length: heaviest }, (_, i) => i + 1);
    /** The weights to try: just the one that levels a scale on which only this symbol is unknown, or all of them. */
    const possible = (symbol: number) => {
      if (tryAll) return all;
      const count = (side: number[]) => side.filter(other => other === symbol).length;
      const rest = (side: number[]) => side.filter(other => other !== symbol);
      const scale = scales.find(({ left, right }) => known(rest(left)) && known(rest(right)) && count(left) !== count(right));
      if (!scale) return all;
      const weight = (weigh(rest(scale.right)) - weigh(rest(scale.left))) / (count(scale.left) - count(scale.right));
      return Number.isInteger(weight) && weight >= 1 && weight <= heaviest ? [weight] : [];
    };
    const search = () => {
      if (found.size >= enough) return;
      if (scales.some(({ left, right }) => known(left) && known(right) && weigh(left) !== weigh(right))) return;
      // The scale with the fewest unknown symbols is tried first, which keeps the search small.
      const unknowns = [...scales.map(({ left, right }) => [...left, ...right]), ask].map(side => [...new Set(side)].filter(symbol => !weights.has(symbol))).filter(side => side.length > 0);
      const symbol = unknowns.sort((a, b) => a.length - b.length)[0]?.[0];
      if (symbol === undefined) {
        found.add(weigh(ask));
        return;
      }
      for (const weight of possible(symbol)) {
        weights.set(symbol, weight);
        search();
      }
      weights.delete(symbol);
    };
    search();
    return found;
  }

  it('has the same totals whether weights are worked out from the scales or all tried', () => {
    for (const level of levels) {
      for (let seed = 0; seed < 10; seed++) {
        const { prompt } = draw('balance-puzzle', level, seed);
        for (const scales of [prompt.scales, ...prompt.scales.map((_, dropped) => prompt.scales.filter((_, i) => i !== dropped))]) {
          const [workedOut, tried] = [false, true].map(tryAll => totals(scales, prompt.weigh, prompt.unit, { heaviest: 12, tryAll }));
          expect(workedOut, `level ${level} seed ${seed}`).toEqual(tried);
        }
      }
    }
  });

  it('has exactly one total that keeps every scale level', () => {
    everyQuestion('balance-puzzle', ({ prompt, options, answer }, name) => {
      expect(totals(prompt.scales, prompt.weigh, prompt.unit), name).toEqual(new Set([options[answer]]));
      expect(options).toHaveLength(6);
    });
  });

  it('needs every scale: without any one of them the answer is open', () => {
    for (const level of levels) {
      for (let seed = 0; seed < 15; seed++) {
        const { prompt } = draw('balance-puzzle', level, seed);
        prompt.scales.forEach((_, dropped) => expect(totals(prompt.scales.filter((_, i) => i !== dropped), prompt.weigh, prompt.unit, { heaviest: 100, enough: 2 }).size, `level ${level} seed ${seed}`).toBeGreaterThan(1));
      }
    }
  });

  it('shows each named kind of scale, and the kinds add up to the level', () => {
    const used = new Set<string>();
    everyQuestion('balance-puzzle', ({ prompt, rules, level }, name) => {
      const kinds = prompt.scales.map(({ left, right }) => {
        if (left.some(symbol => right.includes(symbol))) return 'cancel';
        return left.length === 1 || right.length === 1 ? 'swap' : 'share';
      });
      expect(kinds.sort(), name).toEqual(rules.map(({ rule }) => rule).sort());
      expect(rules.reduce((sum, { rule }) => sum + costs[rule]!, 0)).toBe(level);
      for (const { left, right } of prompt.scales) expect(Math.max(left.length, right.length), name).toBeLessThanOrEqual(6);
      for (const { rule } of rules) used.add(rule);
    });
    expect([...used].sort()).toEqual(['cancel', 'share', 'swap']);
  });
});

describe('missing-operator', () => {
  const costs: Record<string, number> = { '+': 1, '−': 1, '×': 2, '÷': 3 };
  const symbols: Record<string, string> = { '+': '+', '−': '-', '×': '*', '÷': '/' };
  const sums = new Map<string, (...numbers: number[]) => number>();
  /** The JavaScript engine works the sum out, with its own operator precedence. */
  function work(numbers: number[], operators: string[]): number {
    const key = operators.join('');
    let sum = sums.get(key);
    if (!sum) {
      const names = numbers.map((_, i) => `n${i}`);
      sum = new Function(...names, `return ${names.map((name, i) => (i === 0 ? name : `${symbols[operators[i - 1]!]}${name}`)).join('')}`) as (...numbers: number[]) => number;
      sums.set(key, sum);
    }
    return sum(...numbers);
  }
  /** Whether every step on the way is a whole number. */
  const whole = (numbers: number[], operators: string[]) => numbers.every((_, end) => Number.isInteger(work(numbers.slice(0, end + 1), operators.slice(0, end))));
  const every = (length: number): string[][] => (length === 0 ? [[]] : every(length - 1).flatMap(rest => Object.keys(symbols).map(symbol => [...rest, symbol])));

  it.each(levels)('has exactly one set of operators that gives the result at level %i', level => {
    for (let seed = 0; seed < SEEDS; seed++) {
      const { prompt, options, answer, rules } = draw('missing-operator', level, seed);
      const right = every(prompt.numbers.length - 1).filter(operators => Math.abs(work(prompt.numbers, operators) - prompt.result) < 1e-9);
      expect(right, `level ${level} seed ${seed}`).toEqual([options[answer]]);
      expect(options).toHaveLength(4);
      for (const option of options) expect(option).toHaveLength(prompt.numbers.length - 1);
      expect(options[answer]!.reduce((sum, operator) => sum + costs[operator]!, 0)).toBe(level);
      expect(rules.map(({ rule }) => rule)).toEqual(options[answer]!.map(operator => ({ '+': 'plus', '−': 'minus', '×': 'times', '÷': 'divide' })[operator]));
    }
  }, 60_000);

  it('keeps to whole results from 0 and small numbers, so no step needs a fraction', () => {
    everyQuestion('missing-operator', ({ prompt, options, answer }, name) => {
      expect(Number.isInteger(prompt.result) && prompt.result >= 0, name).toBe(true);
      prompt.numbers.forEach((number, i) => expect(number >= 2 && number <= (i === 0 ? 999 : 99), name).toBe(true));
      expect(whole(prompt.numbers, options[answer]!), name).toBe(true);
    });
  });

  it('offers at least two wrong options that divide evenly too', () => {
    everyQuestion('missing-operator', ({ prompt, options }, name) => {
      expect(options.filter(option => whole(prompt.numbers, option)).length, name).toBeGreaterThanOrEqual(3);
    });
  });

  it('keeps to numbers below 100 at the easiest level', () => {
    for (let seed = 0; seed < 300; seed++) expect(Math.max(...draw('missing-operator', MIN_LEVEL, seed).prompt.numbers), `seed ${seed}`).toBeLessThan(100);
  });

  it.each(levels)('hardly ever repeats a question at level %i', level => {
    const SAMPLE = 300;
    const seen = new Set(Array.from({ length: SAMPLE }, (_, seed) => JSON.stringify(draw('missing-operator', level, seed).prompt)));
    expect(seen.size / SAMPLE).toBeGreaterThan(0.9);
  }, 60_000);

  it.each(levels.filter(level => level > 1))('cannot be guessed without working out the result at level %i', level => {
    const count = (option: string[], symbol: string) => option.filter(operator => operator === symbol).length;
    const guesses: Record<string, (option: string[], options: string[][], numbers: number[]) => number> = {
      'divides evenly': (option, _, numbers) => Number(whole(numbers, option)),
      hardest: option => option.reduce((sum, operator) => sum + costs[operator]!, 0),
      easiest: option => -option.reduce((sum, operator) => sum + costs[operator]!, 0),
      'most like the others': (option, options) => options.flatMap(other => other.filter((operator, i) => operator === option[i])).length,
      'least like the others': (option, options) => -options.flatMap(other => other.filter((operator, i) => operator === option[i])).length,
      ...Object.fromEntries(Object.keys(costs).map(symbol => [`most ${symbol}`, (option: string[]) => count(option, symbol)]))
    };
    const right = new Map<string, number>();
    const SAMPLE = 400;
    for (let seed = 0; seed < SAMPLE; seed++) {
      const { prompt, options, answer } = draw('missing-operator', level, seed);
      for (const [name, score] of Object.entries(guesses)) {
        const scores = options.map(option => score(option, options, prompt.numbers));
        const best = Math.max(...scores);
        // A tie is split evenly, as a guesser would.
        if (scores[answer] === best) right.set(name, (right.get(name) ?? 0) + 1 / scores.filter(value => value === best).length);
      }
    }
    for (const [name, hits] of right) expect(hits / SAMPLE, `${name} at level ${level}`).toBeLessThan(0.4);
  }, 60_000);
});
