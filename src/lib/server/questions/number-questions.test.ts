import { describe, expect, it } from 'vitest';
import { checkQuestion, MAX_LEVEL, MIN_LEVEL, practiceQuestion, type Question, type QuestionType } from './index.js';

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
  const nearly = (a: number, b: number) => Math.abs(a - b) < 1e-9;
  /** Next number under each rule that explains the whole list; `least` is how many numbers it takes to show the rule. */
  const next: Record<string, { least: number; of: (v: number[]) => number[] }> = {
    add: { least: 3, of: v => range(-99, 99).filter(d => d !== 0 && v.every((x, i) => i === 0 || x === v[i - 1]! + d)).map(d => v.at(-1)! + d) },
    multiply: { least: 3, of: v => [1 / 3, 1 / 2, 2, 3].filter(r => v.every((x, i) => i === 0 || nearly(x, v[i - 1]! * r))).map(r => v.at(-1)! * r) },
    'growing-step': { least: 4, of: v => range(-20, 20).filter(g => g !== 0 && v.every((x, i) => i < 2 || x - v[i - 1]! === v[i - 1]! - v[i - 2]! + g)).map(g => 2 * v.at(-1)! - v.at(-2)! + g) },
    'sum-of-two': { least: 4, of: v => (v.every((x, i) => i < 2 || x === v[i - 1]! + v[i - 2]!) ? [v.at(-1)! + v.at(-2)!] : []) },
    'multiply-add': { least: 4, of: v => [2, 3].flatMap(r => range(-9, 9).filter(c => c !== 0 && v.every((x, i) => i === 0 || x === v[i - 1]! * r + c)).map(c => v.at(-1)! * r + c)) }
  };
  const explain = (v: number[]) => Object.entries(next).flatMap(([rule, { least, of }]) => (v.length >= least ? of(v).map(value => ({ rules: [rule], cost: costs[rule]!, value })) : []));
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
    // At level 3, seeds 2494 and 2695 pair two series that together make one simple series.
    for (const seed of [...Array(SEEDS).keys(), 2494, 2695]) {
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
      expect([prompt.terms.length, prompt.missing], name).toEqual(two ? [8, 2] : [6, 1]);
      expect(options).toHaveLength(6);
      for (const option of options) expect(option).toHaveLength(prompt.missing);
      if (two) for (const i of [0, 1]) for (const [value] of options.map(option => [option[i]!])) expect(options.filter(option => option[i] === value).length).toBeGreaterThan(1);
    });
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
  type Line = [number, number, number];
  const first: Record<string, (a: number, b: number) => number> = { sum: (a, b) => a + b, difference: (a, b) => Math.abs(a - b), product: (a, b) => a * b };
  /** Every rule in the family, as a test of one finished line. */
  const family: { rules: string[]; holds: (line: Line) => boolean }[] = [
    ...range(-60, 60).filter(d => d !== 0).map(d => ({ rules: ['step'], holds: ([a, b, c]: Line) => b === a + d && c === b + d })),
    ...[...Object.entries(first), ['difference', (a: number, b: number) => a - b] as const, ['difference', (a: number, b: number) => b - a] as const].flatMap(([rule, of]) => [
      { rules: [rule], holds: ([a, b, c]: Line) => c === of(a, b) },
      ...range(-9, 9).filter(k => k !== 0).map(k => ({ rules: [rule, 'then-add'], holds: ([a, b, c]: Line) => c === of(a, b) + k })),
      ...range(2, 4).map(k => ({ rules: [rule, 'then-multiply'], holds: ([a, b, c]: Line) => c === of(a, b) * k }))
    ]),
    ...[[1, 2], [2, 1], [1, 3], [3, 1]].map(([p, q]) => ({ rules: ['weighted'], holds: ([a, b, c]: Line) => c === p! * a + q! * b }))
  ];
  const costOf = (rules: string[]) => rules.reduce((sum, rule) => sum + costs[rule]!, 0);
  /** Every rule that explains the finished grid, read across or down. */
  function readings(v: number[]) {
    const across: Line[] = [0, 3, 6].map(i => [v[i]!, v[i + 1]!, v[i + 2]!]);
    const down: Line[] = [0, 1, 2].map(i => [v[i]!, v[i + 3]!, v[i + 6]!]);
    return family.filter(({ holds }) => across.every(holds) || down.every(holds)).map(({ rules }) => rules);
  }

  /** For each rule that fits both finished rows or columns, a test of the number that would complete the last one. */
  function finished(v: number[]) {
    const across: Line[] = [[v[0]!, v[1]!, v[2]!], [v[3]!, v[4]!, v[5]!]];
    const down: Line[] = [[v[0]!, v[3]!, v[6]!], [v[1]!, v[4]!, v[7]!]];
    return family.flatMap(({ holds }) => [
      ...(across.every(holds) ? [(value: number) => holds([v[6]!, v[7]!, value])] : []),
      ...(down.every(holds) ? [(value: number) => holds([v[2]!, v[5]!, value])] : [])
    ]);
  }

  it.each(levels)('has exactly one option that fits any rule, and names the simplest, at level %i', level => {
    // Seeds 275, 435 and 750 once drew grids that also worked as the gap between two numbers.
    for (const seed of [...Array(SEEDS).keys(), 275, 435, 750]) {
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

  it('usually offers the number that leaving out the last operation would give', () => {
    const offered: boolean[] = [];
    everyQuestion('number-grid', ({ prompt, options, answer, rules }, name) => {
      if (rules.length < 2) return;
      const of = first[rules[0]!.rule]!;
      const v = [...prompt.cells, options[answer]!];
      const own = rules.map(({ rule }) => rule).join();
      const directions = [v, [0, 3, 6, 1, 4, 7, 2, 5, 8].map(i => v[i]!)].filter(cells =>
        family.some(({ rules: names, holds }) => names.join() === own && [0, 3, 6].every(i => holds([cells[i]!, cells[i + 1]!, cells[i + 2]!])))
      );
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

describe('balance-puzzle', () => {
  const costs: Record<string, number> = { swap: 1, share: 2, cancel: 3 };
  type Scale = { left: number[]; right: number[] };
  /** Every total the asked side could have, in units, over all whole weights up to 40 that keep every scale level. */
  function totals(scales: Scale[], ask: number[], unit: number): Set<number> {
    const weights = new Map([[unit, 1]]);
    const found = new Set<number>();
    const weigh = (side: number[]) => side.reduce((sum, symbol) => sum + weights.get(symbol)!, 0);
    const known = (side: number[]) => side.every(symbol => weights.has(symbol));
    const search = () => {
      if (scales.some(({ left, right }) => known(left) && known(right) && weigh(left) !== weigh(right))) return;
      // The scale with the fewest unknown symbols is tried first, which keeps the search small.
      const unknowns = [...scales.map(({ left, right }) => [...left, ...right]), ask].map(side => [...new Set(side)].filter(symbol => !weights.has(symbol))).filter(side => side.length > 0);
      const symbol = unknowns.sort((a, b) => a.length - b.length)[0]?.[0];
      if (symbol === undefined) {
        found.add(weigh(ask));
        return;
      }
      for (let weight = 1; weight <= 40; weight++) {
        weights.set(symbol, weight);
        search();
      }
      weights.delete(symbol);
    };
    search();
    return found;
  }

  it('has exactly one total that keeps every scale level', () => {
    everyQuestion('balance-puzzle', ({ prompt, options, answer }, name) => {
      expect(totals(prompt.scales, prompt.weigh, prompt.unit), name).toEqual(new Set([options[answer]]));
      expect(options).toHaveLength(6);
    });
  });

  it('usually offers the total for one symbol when two are asked for, and for two when one is', () => {
    const offered: boolean[] = [];
    everyQuestion('balance-puzzle', ({ prompt, options, answer }) => {
      offered.push(options.includes(prompt.weigh.length === 2 ? options[answer]! / 2 : options[answer]! * 2));
    });
    expect(share(offered)).toBeGreaterThan(0.7);
  });

  it('needs every scale: without any one of them the answer is open', () => {
    for (const level of [3, 4, 5, 6]) {
      for (let seed = 0; seed < 25; seed++) {
        const { prompt } = draw('balance-puzzle', level, seed);
        if (prompt.scales.length > 3) continue;
        prompt.scales.forEach((_, dropped) => expect(totals(prompt.scales.filter((_, i) => i !== dropped), prompt.weigh, prompt.unit).size, `level ${level} seed ${seed}`).toBeGreaterThan(1));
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
      for (const number of prompt.numbers) expect(number >= 2 && number <= 12, name).toBe(true);
      const operators = options[answer]!;
      prompt.numbers.forEach((_, end) => expect(Number.isInteger(work(prompt.numbers.slice(0, end + 1), operators.slice(0, end))), name).toBe(true));
    });
  });

  it('offers the wrong operators whose results come closest', () => {
    everyQuestion('missing-operator', ({ prompt, options, answer }, name) => {
      const away = (operators: string[]) => Math.abs(work(prompt.numbers, operators) - prompt.result);
      const wrong = every(prompt.numbers.length - 1).map(away).filter(distance => distance > 1e-9).sort((a, b) => a - b);
      const offered = options.filter((_, i) => i !== answer).map(away).sort((a, b) => a - b);
      offered.forEach((distance, i) => expect(distance, name).toBeCloseTo(wrong[i]!, 6));
    });
  }, 60_000);
});
