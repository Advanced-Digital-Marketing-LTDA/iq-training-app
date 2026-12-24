import { type Cell, type Draft, type Fold, placeAnswer, plansCosting } from './question.js';
import { type Random, redrawUntil } from './random.js';
import { cellKey, inReadingOrder } from './shapes.js';

const SIZE = 6;
const MOST_FOLDS = 3;
const MOST_EXTRA_HOLES = 2;
const WRONG_OPTIONS = 5;
/** How many folded sheets to try for the wrong options of one question. */
const SHEET_TRIES = 160;

const CELLS: readonly Cell[] = Array.from({ length: SIZE * SIZE }, (_, i) => ({ x: i % SIZE, y: Math.floor(i / SIZE) }));

const VALUES: Record<Fold['line'], (cell: Cell) => number> = { x: ({ x }) => x, y: ({ y }) => y, 'x+y': ({ x, y }) => x + y, 'x-y': ({ x, y }) => x - y };
/** Where a cell lands on the other side of the line. */
const LANDINGS: Record<Fold['line'], (cell: Cell, at: number) => Cell> = {
  x: ({ x, y }, at) => ({ x: 2 * at - x, y }),
  y: ({ x, y }, at) => ({ x, y: 2 * at - y }),
  'x+y': ({ x, y }, at) => ({ x: at - y, y: at - x }),
  'x-y': ({ x, y }, at) => ({ x: y + at, y: x - at })
};

const isMoving = ({ line, at, over }: Fold, cell: Cell) => (over === 'more' ? VALUES[line](cell) > at : VALUES[line](cell) < at);

interface FoldRule {
  rule: string;
  cost: number;
  lines: readonly Fold['line'][];
  /** Whether a fold that moves this share of the paper is one of these. */
  suits(share: number): boolean;
}

const FOLDS: readonly FoldRule[] = [
  { rule: 'half', cost: 1, lines: ['x', 'y'], suits: share => share === 0.5 },
  { rule: 'part', cost: 2, lines: ['x', 'y'], suits: share => share < 0.5 },
  { rule: 'corner', cost: 3, lines: ['x+y', 'x-y'], suits: () => true }
];

const between = Array.from({ length: SIZE - 1 }, (_, i) => i + 0.5);
/** Every place a fold can go: between any two columns or rows, or along any diagonal. */
const POSITIONS: Record<Fold['line'], readonly number[]> = {
  x: between,
  y: between,
  'x+y': Array.from({ length: 2 * SIZE - 3 }, (_, i) => i + 1),
  'x-y': Array.from({ length: 2 * SIZE - 3 }, (_, i) => i + 2 - SIZE)
};

/** What is left lying flat after some folds, with the ways to fold it further that have been worked out so far. */
interface Paper {
  cells: readonly Cell[];
  /** The squares where some layer is only half a square, since a diagonal fold runs through it. A hole there would tear the crease. */
  halves: ReadonlySet<number>;
  ways: Map<FoldRule, FoldedPaper[]>;
}

interface FoldedPaper extends Paper {
  fold: Fold;
  /** The paper before this fold. */
  before: Paper;
}

const SHEET: Omit<Paper, 'ways'> = { cells: CELLS, halves: new Set() };

function foldPaper(before: Paper, fold: Fold): FoldedPaper {
  const landing = (cell: Cell) => cellKey(LANDINGS[fold.line](cell, fold.at));
  const creased = before.cells.filter(cell => VALUES[fold.line](cell) === fold.at).map(cellKey);
  const moved = before.cells.filter(cell => isMoving(fold, cell) && before.halves.has(cellKey(cell))).map(landing);
  return { cells: before.cells.filter(cell => !isMoving(fold, cell)), halves: new Set([...before.halves, ...creased, ...moved]), ways: new Map(), fold, before };
}

/** Every way to make this kind of fold in the paper. Folded paper has to land on whole squares of paper. */
function waysToFold(paper: Paper, rule: FoldRule): FoldedPaper[] {
  const { cells, halves, ways } = paper;
  const known = ways.get(rule);
  if (known) return known;
  const under = new Set(cells.map(cellKey).filter(key => !halves.has(key)));
  const found = rule.lines
    .flatMap(line => POSITIONS[line].flatMap(at => [{ line, at, over: 'more' as const }, { line, at, over: 'less' as const }]))
    .filter(fold => {
      let moving = 0;
      for (const cell of cells) {
        if (!isMoving(fold, cell)) continue;
        if (!under.has(cellKey(LANDINGS[fold.line](cell, fold.at)))) return false;
        moving++;
      }
      return moving > 0 && rule.suits(moving / cells.length);
    })
    .map(fold => foldPaper(paper, fold));
  ways.set(rule, found);
  return found;
}

/** Folds the paper by the plan without moving a kept cell, or gives null when none of the folds it needs is possible. */
function foldByPlan(random: Random, sheet: Paper, plan: readonly FoldRule[], kept: readonly Cell[]): Paper | null {
  let paper = sheet;
  for (const rule of plan) {
    const possible = waysToFold(paper, rule).filter(({ fold }) => !kept.some(cell => isMoving(fold, cell)));
    if (possible.length === 0) return null;
    paper = random.pick(possible);
  }
  return paper;
}

const isFolded = (paper: Paper): paper is FoldedPaper => 'before' in paper;

function foldsOf(paper: Paper): Fold[] {
  return isFolded(paper) ? [...foldsOf(paper.before), paper.fold] : [];
}

/** The holes in reading order once the paper is opened again, or null when a hole would tear a crease or a fold makes no difference. */
function openPaper(folded: Paper, punches: readonly Cell[]): Cell[] | null {
  if (punches.some(cell => folded.halves.has(cellKey(cell)))) return null;
  let holes = [...punches];
  for (let paper = folded; isFolded(paper); paper = paper.before) {
    const { fold, before } = paper;
    const cells = new Set(before.cells.map(cellKey));
    // The paper that lay across the fold has the same holes, where there was any.
    const across = holes.map(hole => LANDINGS[fold.line](hole, fold.at)).filter(cell => cells.has(cellKey(cell)));
    if (across.length === 0) return null;
    holes = [...holes, ...across];
  }
  return inReadingOrder(holes);
}

const holesKey = (holes: readonly Cell[]) => holes.map(cellKey).join(' ');

/** The level is the cost of the folds plus one for every hole after the first. */
export function drawPaperFolding(random: Random, level: number): Draft<'paper-folding'> {
  // Paper folded in half again and again opens to a pattern more regular than any wrong option, so another kind of fold joins in.
  const plans = Array.from({ length: MOST_EXTRA_HOLES + 1 }, (_, extraHoles) =>
    plansCosting(level - extraHoles, FOLDS, MOST_FOLDS)
      .filter(plan => plan.length === 1 || plan.some(({ rule }) => rule !== 'half'))
      .map(plan => ({ plan, extraHoles }))
  ).flat();
  /** How many wrong options have no more holes than the right one. The others have no fewer. */
  const fewer = random.int(0, WRONG_OPTIONS);
  const sheet: Paper = { ...SHEET, ways: new Map() };
  // The plan is drawn again too, because some can't be folded: a triangle has no half fold between two columns.
  const { plan, extraHoles, folds, punches, right, wrong } = redrawUntil(random, 'a folded sheet', () => {
    const { plan, extraHoles } = random.pick(plans);
    const folded = foldByPlan(random, sheet, plan, []);
    if (!folded) return null;
    const places = folded.cells.filter(cell => !folded.halves.has(cellKey(cell)));
    const punches = random.shuffle(places).slice(0, extraHoles + 1);
    const right = punches.length > extraHoles ? openPaper(folded, punches) : null;
    if (!right) return null;
    // Wrong options are what other sheets, folded as often and punched in the same places, open to. The right one can come anywhere
    // when they are put in order of their holes, so counting them gives nothing away.
    const others = new Map<string, Cell[]>();
    let withFewer = fewer;
    let withMore = WRONG_OPTIONS - fewer;
    for (let tries = 0; tries < SHEET_TRIES && others.size < WRONG_OPTIONS; tries++) {
      const refolded = foldByPlan(random, sheet, plan.map(() => random.pick(FOLDS)), punches);
      const opened = refolded && openPaper(refolded, punches);
      if (!opened || holesKey(opened) === holesKey(right) || others.has(holesKey(opened))) continue;
      if (opened.length <= right.length && withFewer > 0) withFewer--;
      else if (opened.length >= right.length && withMore > 0) withMore--;
      else continue;
      others.set(holesKey(opened), opened);
    }
    return others.size === WRONG_OPTIONS ? { plan, extraHoles, folds: foldsOf(folded), punches, right, wrong: [...others.values()] } : null;
  });
  return {
    prompt: { size: SIZE, folds, punches },
    ...placeAnswer(random, right, wrong),
    rules: [...plan.map(({ rule }) => ({ rule })), ...new Array<string>(extraHoles).fill('extra-hole').map(rule => ({ rule }))]
  };
}
