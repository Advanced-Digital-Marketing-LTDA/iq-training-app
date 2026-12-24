import { type Choice, choicesCosting, type Clue, type Draft, NOTHING, placeAnswer, rulesOf } from './question.js';
import { type Random, redrawUntil } from './random.js';

const FEWEST_NAMES = 4;
const NAMES = ['Ana', 'Ben', 'Cara', 'Dan', 'Eva', 'Finn', 'Gia', 'Hugo', 'Ivy', 'Jack', 'Kira', 'Leo', 'Mia', 'Noah', 'Olga', 'Paul', 'Rosa', 'Sam', 'Tara', 'Victor'];

const EXTRA_NAMES: readonly Choice[] = [0, 1, 2].map(extra => ({ rules: new Array<string>(extra).fill('extra-name'), cost: 2 * extra }));

interface ClueChoice extends Choice {
  rules: readonly Clue['kind'][];
}
const BEFORE: ClueChoice = { rules: ['before'], cost: 1 };
const NOT_AT: ClueChoice = { rules: ['not-at'], cost: 1 };
const BESIDE: ClueChoice = { rules: ['beside'], cost: 2 };
const BETWEEN: ClueChoice = { rules: ['between'], cost: 2 };

/** Who stands where: each name's place, counted from 1 at the left. */
type Line = ReadonlyMap<string, number>;

const arrangements = (names: readonly string[]): string[][] => (names.length === 0 ? [[]] : names.flatMap((name, i) => arrangements(names.toSpliced(i, 1)).map(rest => [name, ...rest])));

const lineOf = (order: readonly string[]): Line => new Map(order.map((name, i) => [name, i + 1]));

function isTrue(clue: Clue, line: Line): boolean {
  const at = line.get(clue.name)!;
  if (clue.kind === 'not-at') return at !== clue.place;
  if (clue.kind === 'between') {
    const [one, two] = clue.others.map(other => line.get(other)!) as [number, number];
    return at > Math.min(one, two) && at < Math.max(one, two);
  }
  const other = line.get(clue.other)!;
  return clue.kind === 'before' ? at < other : Math.abs(at - other) === 1;
}

function drawClue(random: Random, kind: Clue['kind'], names: readonly string[]): Clue {
  const [name, other, another] = random.shuffle(names) as [string, string, string];
  if (kind === 'not-at') return { kind, name, place: random.int(1, names.length) };
  return kind === 'between' ? { kind, name, others: [other, another] } : { kind, name, other };
}

export function drawOrdering(random: Random, level: number): Draft<'ordering'> {
  const plan = random.pick(choicesCosting(level, [EXTRA_NAMES, [BEFORE], [NOTHING, NOT_AT], [NOTHING, BESIDE], [NOTHING, BETWEEN]]));
  const [{ rules: extra }, ...used] = plan as [Choice, ...ClueChoice[]];
  const kinds = used.flatMap(({ rules }) => rules);
  const names = random.shuffle(NAMES).slice(0, FEWEST_NAMES + extra.length);
  const lines = arrangements(names).map(lineOf);

  const { clues, place, right } = redrawUntil(random, 'clues that tell who stands there', () => {
    const truth = random.pick(lines);
    const place = random.int(1, names.length);
    const whoIsThere = (line: Line) => names.find(name => line.get(name) === place)!;
    const right = whoIsThere(truth);
    /** The lines that fit the clues but put someone else there. */
    const against = (clues: readonly Clue[], among: readonly Line[]) => among.filter(line => whoIsThere(line) !== right && clues.every(clue => isTrue(clue, line)));

    let clues: Clue[] = [];
    let left: Line[] = against([], lines);
    while (left.length > 0) {
      const clue = drawClue(random, random.pick(kinds), names);
      const still = isTrue(clue, truth) ? against([clue], left) : left;
      if (still.length < left.length) clues.push(clue);
      left = still;
    }
    // Leaves out every clue that the others make unnecessary.
    for (const clue of clues) {
      const without = clues.filter(other => other !== clue);
      if (against(without, lines).length === 0) clues = without;
    }
    return kinds.every(kind => clues.some(clue => clue.kind === kind)) ? { clues, place, right } : null;
  });
  return { prompt: { names, clues, place }, ...placeAnswer(random, right, names.filter(name => name !== right)), rules: rulesOf(plan) };
}
