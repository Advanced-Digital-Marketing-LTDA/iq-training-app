import { NAMES } from './names.js';
import { type Choice, choicesCosting, type Draft, NOTHING, placeAnswer, type PointsClue, type PointsPlace, rulesOf } from './question.js';
import { type Random, redrawUntil } from './random.js';

const FEWEST_NAMES = 4;
const EXTRA_NAMES: readonly Choice[] = [0, 1, 2].map(extra => ({ rules: new Array<string>(extra).fill('extra-name'), cost: 2 * extra }));
const MORE: Choice = { rules: ['more'], cost: 1 };
const TIMES: Choice = { rules: ['times'], cost: 2 };
const TOTAL: Choice = { rules: ['total'], cost: 3 };
const SECOND: Choice = { rules: ['second-most'], cost: 1 };

const MOST_POINTS = 60;
const BIGGEST_GAP = 15;

type Points = ReadonlyMap<string, number>;
/** A clue that gives the points of either of two people from those of the other. */
type Link = Exclude<PointsClue, { kind: 'known' }>;

/** The points of the other person in a clue when `name` has this many. */
function otherPoints(clue: Link, name: string, points: number): number {
  if (clue.kind === 'total') return clue.total - points;
  const isFirst = clue.name === name;
  if (clue.kind === 'times') return isFirst ? points / clue.times : points * clue.times;
  return isFirst === (clue.kind === 'more') ? points - clue.by : points + clue.by;
}

/** Who a clue about this person tells the points of when they have this many, and those points. */
function tells(clue: PointsClue, name: string, points: number): readonly [string, number] | null {
  if (clue.kind === 'known') return clue.name === name ? [name, clue.points] : null;
  const [one, two] = clue.kind === 'total' ? clue.names : [clue.name, clue.other];
  if (one !== name && two !== name) return null;
  return [one === name ? two : one, otherPoints(clue, name, points)];
}

const isPossible = (points: number) => Number.isInteger(points) && points > 0;

/** The points of everyone that the clues link to this person when they have this many, or null when that breaks a clue. */
function spread(clues: readonly PointsClue[], start: string, points: number): Points | null {
  const known = new Map([[start, points]]);
  for (const [name, has] of known) {
    for (const clue of clues) {
      const told = tells(clue, name, has);
      if (!told) continue;
      const [other, gets] = told;
      if (!isPossible(gets) || (known.get(other) ?? gets) !== gets) return null;
      known.set(other, gets);
    }
  }
  return known;
}

/** Every way the points can be when the clues are true. The points that nothing ties down go up to `MOST_POINTS`. */
function* ways(names: readonly string[], clues: readonly PointsClue[]): Generator<Points> {
  const [start] = names;
  if (start === undefined) return yield new Map();
  const group = Array.from({ length: MOST_POINTS }, (_, i) => spread(clues, start, i + 1)).filter(points => points !== null);
  if (group.length === 0) return;
  for (const rest of ways(names.filter(name => !group[0]!.has(name)), clues)) for (const points of group) yield new Map([...points, ...rest]);
}

const RANKS: Record<PointsPlace, number> = { most: 0, 'second-most': 1, fewest: -1 };

const whoIsAt = (place: PointsPlace, points: Points): string => [...points].sort(([, a], [, b]) => b - a).at(RANKS[place])![0];

const allDiffer = (points: Points) => new Set(points.values()).size === points.size;

/** Whether the clues leave room for someone else at the place. */
function isOpen(names: readonly string[], clues: readonly PointsClue[], place: PointsPlace, right: string): boolean {
  for (const points of ways(names, clues)) if (allDiffer(points) && whoIsAt(place, points) !== right) return true;
  return false;
}

/** A clue that links two people, either of them first. */
function drawPair(random: Random, kind: 'more' | 'times', names: readonly [string, string]): Link {
  const [name, other] = random.shuffle(names) as [string, string];
  if (kind === 'times') return { kind, name, other, times: random.int(2, 3) };
  return { kind: random.pick(['more', 'fewer']), name, other, by: random.int(1, BIGGEST_GAP) };
}

export function drawComparison(random: Random, level: number): Draft<'comparison'> {
  const plan = random.pick(choicesCosting(level, [EXTRA_NAMES, [MORE], [NOTHING, TIMES], [NOTHING, TOTAL], [NOTHING, SECOND]])) as [Choice, Choice, Choice, Choice, Choice];
  const [{ rules: extra }, , times, total, second] = plan;
  const names = random.shuffle(NAMES).slice(0, FEWEST_NAMES + extra.length);
  const place = second === SECOND ? 'second-most' : random.pick(['most', 'fewest'] as const);

  const { clues, right } = redrawUntil(random, 'clues that tell who is at the place', () => {
    const line = random.shuffle(names);
    // With a total, the people are in two groups that no clue links. The total gives the points of one group, and a number those of the other.
    const inTotal = total === TOTAL ? random.int(2, names.length - 1) : 0;
    const starts = new Set([0, inTotal]);
    const joined = line.map((_, i) => i).filter(i => !starts.has(i));
    const timesAt = times === TIMES ? random.pick(joined) : null;
    const points = new Map<string, number>();
    const clues: PointsClue[] = [];
    line.forEach((name, i) => {
      if (!joined.includes(i)) return points.set(name, random.int(1, MOST_POINTS));
      const other = line[random.int(i < inTotal ? 0 : inTotal, i - 1)]!;
      const clue = drawPair(random, i === timesAt ? 'times' : 'more', [name, other]);
      clues.push(clue);
      points.set(name, otherPoints(clue, other, points.get(other)!));
    });
    if (!allDiffer(points) || ![...points.values()].every(has => isPossible(has) && has <= MOST_POINTS)) return null;
    if (total === TOTAL) {
      const [one, two] = random.shuffle(line.slice(0, inTotal)) as [string, string];
      // The distance between the two has to be known, and a "times" clue doesn't tell one.
      if (!spread(clues.filter(clue => clue.kind !== 'times'), one, points.get(one)!)?.has(two)) return null;
      clues.push({ kind: 'total', names: [one, two], total: points.get(one)! + points.get(two)! });
    }
    // "More" and "fewer" alone put everyone in order, whatever the numbers.
    if (total === TOTAL || times === TIMES) {
      const name = random.pick(line.slice(inTotal));
      clues.push({ kind: 'known', name, points: points.get(name)! });
    }
    const right = whoIsAt(place, points);
    return clues.every(clue => isOpen(names, clues.filter(other => other !== clue), place, right)) ? { clues, right } : null;
  });
  return { prompt: { names, clues: random.shuffle(clues), place }, ...placeAnswer(random, right, names.filter(name => name !== right)), rules: rulesOf(plan) };
}
