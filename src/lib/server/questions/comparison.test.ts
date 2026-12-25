import { describe, expect, it } from 'vitest';
import { cannotBeGuessed, draw, forAnyQuestion, levels } from '../testing/questions.js';
import type { Question } from './index.js';

// These tests solve each question by trying every number of points, and share no rule code with the app.
type Prompt = Extract<Question, { type: 'comparison' }>['prompt'];
type Clue = Prompt['clues'][number];
type Points = Record<string, number>;

/** Higher than anyone gets while the person that the clues start from has up to 60. */
const MOST = 260;
const SEEDS = 60;
const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

const peopleIn = (clue: Clue): string[] => (clue.kind === 'total' ? clue.names : 'other' in clue ? [clue.name, clue.other] : [clue.name]);

function isTrue(clue: Clue, points: Points): boolean {
  switch (clue.kind) {
    case 'more':
      return points[clue.name]! - points[clue.other]! === clue.by;
    case 'fewer':
      return points[clue.other]! - points[clue.name]! === clue.by;
    case 'times':
      return points[clue.name] === points[clue.other]! * clue.times;
    case 'total':
      return points[clue.names[0]]! + points[clue.names[1]]! === clue.total;
    case 'known':
      return points[clue.name] === clue.points;
  }
}

/** Every number that a clue could give next to the points that are set, right or wrong. */
function numbersNear(clue: Clue, points: Points): number[] {
  const [set = 0] = peopleIn(clue).flatMap(name => points[name] ?? []);
  const amount = { more: 'by', fewer: 'by', times: 'times', total: 'total', known: 'points' }[clue.kind];
  const number = (clue as unknown as Points)[amount]!;
  return [...new Set([number, set + number, set - number, number - set, set * number, set / number])].filter(near => Number.isInteger(near) && near >= 0);
}

/** Everyone's points in every way that the clues allow, one person after another, from 0 to `most`. */
function* everyWay(names: string[], clues: Clue[], most: number, points: Points = {}): Generator<Points> {
  if (names.every(name => name in points)) {
    yield points;
    return;
  }
  const has = (name: string) => name in points;
  // Someone a clue ties to somebody who is done has one number at most, so they come first.
  const next = names.find(name => !has(name) && clues.some(clue => peopleIn(clue).includes(name) && peopleIn(clue).every(other => other === name || has(other)))) ?? names.find(name => !has(name))!;
  const about = clues.filter(clue => peopleIn(clue).includes(next) && peopleIn(clue).every(other => other === next || has(other)));
  for (const number of about[0] ? numbersNear(about[0], points) : range(0, most)) {
    const tried = { ...points, [next]: number };
    if (about.every(clue => isTrue(clue, tried))) yield* everyWay(names, clues, most, tried);
  }
}

const inOrder = (points: Points) => Object.entries(points).sort(([, a], [, b]) => b - a).map(([name]) => name);
const areDifferent = (points: Points) => new Set(Object.values(points)).size === Object.keys(points).length;
const at = (place: Prompt['place'], order: string[]) => ({ most: order[0]!, 'second-most': order[1]!, fewest: order.at(-1)! })[place];

/** Who can be at the place, as far as the clues allow. Stops once it is somebody other than `right`. */
function whoCanBe({ names, place }: Prompt, clues: Clue[], right: string, most: number): Set<string> {
  const who = new Set<string>();
  for (const points of everyWay(names, clues, most)) {
    if (areDifferent(points)) who.add(at(place, inOrder(points)));
    if ([...who].some(name => name !== right)) break;
  }
  return who;
}

describe('comparison', () => {
  it('has one name that fits the place whatever points the clues allow, and needs every clue', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt, options, answer } = draw('comparison', level, seed);
      const name = `level ${level} seed ${seed}`;
      const right = options[answer]!;
      expect(new Set(prompt.names).size, name).toBe(prompt.names.length);
      expect([...options].sort(), name).toEqual([...prompt.names].sort());
      expect([...whoCanBe(prompt, prompt.clues, right, MOST)], name).toEqual([right]);
      for (const left of prompt.clues.keys()) expect([...whoCanBe(prompt, prompt.clues.toSpliced(left, 1), right, MOST)].some(who => who !== right), `${name}: without clue ${left + 1}`).toBe(true);
    });
  }, 120_000);

  it('gives everybody a whole number of points from 1 to 60 once one number is known', () => {
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt: { names, clues } } = draw('comparison', level, seed);
        if (!clues.some(({ kind }) => kind === 'known')) continue;
        const ways = [...everyWay(names, clues, MOST)];
        expect(ways, `level ${level} seed ${seed}`).toHaveLength(1);
        for (const points of Object.values(ways[0]!)) expect(points > 0 && points <= 60, `level ${level} seed ${seed}: ${points}`).toBe(true);
      }
    }
  }, 60_000);

  it('gives a total only for two people whose distance the other clues tell', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt: { clues } } = draw('comparison', level, seed);
      const total = clues.find(clue => clue.kind === 'total');
      if (!total) return;
      const steps = clues.filter(clue => clue.kind === 'more' || clue.kind === 'fewer');
      const reached = new Set([total.names[0]]);
      for (const name of reached) for (const step of steps) if (peopleIn(step).includes(name)) for (const other of peopleIn(step)) reached.add(other);
      expect(reached.has(total.names[1]), `level ${level} seed ${seed}`).toBe(true);
    });
  });

  it('grows harder by more names, more kinds of clue and the place in between, which add up to the level', () => {
    const costs: Record<string, number> = { 'extra-name': 2, more: 1, times: 2, total: 3, 'second-most': 1 };
    const used = new Set<string>();
    const kinds = new Set<string>();
    const places = new Set<string>();
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt: { names, clues, place }, rules } = draw('comparison', level, seed);
        const count = (...asked: string[]) => clues.filter(({ kind }) => asked.includes(kind)).length;
        const seen = [
          ...names.slice(4).map(() => 'extra-name'), ...(count('more', 'fewer') > 0 ? ['more'] : []), ...(count('times') > 0 ? ['times'] : []),
          ...(count('total') > 0 ? ['total'] : []), ...(place === 'second-most' ? ['second-most'] : [])
        ];
        expect(rules.map(({ rule }) => rule), `level ${level} seed ${seed}`).toEqual(seen);
        expect(seen.reduce((sum, rule) => sum + costs[rule]!, 0), `level ${level} seed ${seed}`).toBe(level);
        expect(Math.max(count('times'), count('total'), count('known'))).toBeLessThanOrEqual(1);
        for (const rule of seen) used.add(rule);
        for (const clue of clues) kinds.add(clue.kind === 'times' ? `times ${clue.times}` : clue.kind);
        places.add(place);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
    expect([...kinds].sort()).toEqual(['fewer', 'known', 'more', 'times 2', 'times 3', 'total']);
    expect([...places].sort()).toEqual(['fewest', 'most', 'second-most']);
  }, 60_000);

  it.each(levels)('cannot be answered from the list of names or by who the clues mention, at level %i', level => {
    const mentions = (name: string, _: string[], { clues }: Prompt) => clues.filter(clue => peopleIn(clue).includes(name)).length;
    const places = [0, 1, 2, 3].map(place => [`name ${place + 1}`, (name: string, _: string[], { names }: Prompt) => Number(names[place] === name)] as const);
    const known = (name: string, _: string[], { clues }: Prompt) => clues.filter(clue => clue.kind === 'known' && clue.name === name).length;
    // Joins no clues: counts how often someone is above or below another, or adds up only their own gaps. With few people, the one at the end is often there in every clue.
    const gaps = (name: string, { clues }: Prompt, sizeOf: (by: number) => number) => clues.reduce((sum, clue) => {
      if (clue.kind !== 'more' && clue.kind !== 'fewer') return sum;
      const side = clue.name === name ? 1 : clue.other === name ? -1 : 0;
      return sum + side * (clue.kind === 'more' ? 1 : -1) * sizeOf(clue.by);
    }, 0);
    const toward = (prompt: Prompt) => (prompt.place === 'fewest' ? -1 : 1);
    cannotBeGuessed('comparison', level, { 'above others': (name, _, prompt) => toward(prompt) * gaps(name, prompt, () => 1), 'own gaps': (name, _, prompt) => toward(prompt) * gaps(name, prompt, by => by) }, level <= 3 ? 0.85 : 0.6);
    cannotBeGuessed('comparison', level, { ...Object.fromEntries(places), 'most mentioned': mentions, 'least mentioned': (...asked) => -mentions(...asked), 'the one with a number': known }, 0.45);
  }, 60_000);
});
