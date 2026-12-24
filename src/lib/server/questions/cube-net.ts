import { type Cell, type Choice, choicesCosting, type CubeView, type Draft, type Face, NOTHING, placeAnswer, rulesOf } from './question.js';
import { type Random, redrawUntil } from './random.js';
import { cellKey, mirrorShape, turnShape } from './shapes.js';

const FACES = 6;
const WRONG_OPTIONS = 5;

/** What is wrong with a view of a cube. */
type Flaw = 'opposite' | 'order' | 'direction';

interface FlawChoice extends Choice {
  flaw?: Flaw;
}

const FLAWS: readonly (readonly FlawChoice[])[] = [
  // Faces that end up on opposite sides are shown together.
  [NOTHING, { rules: ['opposite'], cost: 1, flaw: 'opposite' }],
  // The three faces do meet at a corner, but go round it the other way.
  [NOTHING, { rules: ['order'], cost: 3, flaw: 'order' }],
  // The three faces are in the right places, but a symbol points the wrong way.
  [NOTHING, { rules: ['direction'], cost: 5, flaw: 'direction' }]
];

const cells = (rows: readonly string[]): Cell[] => rows.flatMap((row, y) => [...row].flatMap((mark, x) => (mark === '#' ? [{ x, y }] : [])));

interface NetChoice extends Choice {
  nets: readonly Cell[][];
}

/** The eleven nets of a cube. */
const NETS: readonly NetChoice[] = [
  {
    ...NOTHING,
    nets: [
      cells(['#...', '####', '#...']),
      cells(['#...', '####', '.#..']),
      cells(['#...', '####', '..#.']),
      cells(['#...', '####', '...#']),
      cells(['.#..', '####', '.#..']),
      cells(['.#..', '####', '..#.'])
    ]
  },
  { rules: ['staggered'], cost: 1, nets: [cells(['##..', '.###', '.#..']), cells(['##..', '.###', '..#.']), cells(['##..', '.###', '...#'])] },
  { rules: ['stairs'], cost: 2, nets: [cells(['##..', '.##.', '..##']), cells(['###..', '..###'])] }
];

type Vector = readonly [number, number, number];
const back = ([a, b, c]: Vector): Vector => [-a, -b, -c];
const across = ([a, b, c]: Vector, [d, e, f]: Vector): Vector => [b * f - c * e, c * d - a * f, a * e - b * d];
const dot = ([a, b, c]: Vector, [d, e, f]: Vector) => a * d + b * e + c * f;
const vectorKey = (vector: Vector) => vector.map(value => value + 0).join();

/** Which way a square of the net points once folded: its right side, its bottom side and out of the cube. */
interface Frame {
  right: Vector;
  down: Vector;
  out: Vector;
}

const START: Frame = { right: [1, 0, 0], down: [0, 1, 0], out: [0, 0, 1] };
/** The neighbours of a square and how each one folds back from it. */
const NEIGHBOURS: readonly { side: Cell; fold(frame: Frame): Frame }[] = [
  { side: { x: 1, y: 0 }, fold: ({ right, down, out }) => ({ right: back(out), down, out: right }) },
  { side: { x: -1, y: 0 }, fold: ({ right, down, out }) => ({ right: out, down, out: back(right) }) },
  { side: { x: 0, y: 1 }, fold: ({ right, down, out }) => ({ right, down: back(out), out: down }) },
  { side: { x: 0, y: -1 }, fold: ({ right, down, out }) => ({ right, down: out, out: back(down) }) }
];

/** Folds a net into a cube. The frames are in the order of the net's squares. */
function foldNet(net: readonly Cell[]): Frame[] {
  const start = net[0]!;
  const folded = new Map([[cellKey(start), { cell: start, frame: START }]]);
  const inNet = new Set(net.map(cellKey));
  for (const { cell, frame } of folded.values()) {
    for (const { side, fold } of NEIGHBOURS) {
      const neighbour = { x: cell.x + side.x, y: cell.y + side.y };
      const key = cellKey(neighbour);
      if (inNet.has(key) && !folded.has(key)) folded.set(key, { cell: neighbour, frame: fold(frame) });
    }
  }
  return net.map(cell => folded.get(cellKey(cell))!.frame);
}

/** All 24 ways to hold the cube, each with its top, front and right faces. */
function viewsOf(frames: readonly Frame[], faces: readonly Face[]): CubeView[] {
  const byOut = new Map(frames.map((frame, i) => [vectorKey(frame.out), { frame, face: faces[i]! }]));
  /** A face as it looks when `up` and `right` are those directions on the screen. */
  const show = (out: Vector, up: Vector, right: Vector): Face => {
    const { frame, face } = byOut.get(vectorKey(out))!;
    const top = [back(frame.down), frame.right, frame.down, back(frame.right)][face.turn]!;
    return { symbol: face.symbol, turn: [up, right, back(up), back(right)].findIndex(way => dot(way, top) === 1) };
  };
  return frames.flatMap(({ out: up }) =>
    frames
      .filter(({ out: front }) => dot(up, front) === 0)
      .map(({ out: front }) => {
        const right = across(back(up), front);
        return { top: show(up, back(front), right), front: show(front, up, right), right: show(right, up, back(front)) };
      })
  );
}

const facesOf = ({ top, front, right }: CubeView) => [top, front, right];
const symbolsKey = (view: CubeView) => facesOf(view).map(({ symbol }) => symbol).join();
const viewKey = (view: CubeView) => facesOf(view).map(({ symbol, turn }) => `${symbol}/${turn}`).join();
const cornerKey = (view: CubeView) => facesOf(view).map(({ symbol }) => symbol).sort((a, b) => a - b).join();

/** What rules a view out for a cube, or null when the cube can be held that way. */
function flawOf(view: CubeView, possible: readonly CubeView[]): Flaw | null {
  if (possible.some(other => viewKey(other) === viewKey(view))) return null;
  if (possible.some(other => symbolsKey(other) === symbolsKey(view))) return 'direction';
  return possible.some(other => cornerKey(other) === cornerKey(view)) ? 'order' : 'opposite';
}

/** Views that all go round the wrong way fit one mirrored cube together, so without another flaw the right option would be the odd one out. */
const canHide = (flaws: readonly Flaw[]) => flaws.some(flaw => flaw !== 'order');

export function drawCubeNet(random: Random, level: number): Draft<'cube-net'> {
  const plans = NETS.flatMap(net => choicesCosting(level - net.cost, FLAWS).map(flaws => ({ net, flaws }))).filter(({ flaws }) => canHide(flaws.flatMap(({ flaw }) => flaw ?? [])));
  const { net, flaws } = random.pick(plans);
  const wanted = flaws.flatMap(({ flaw }) => flaw ?? []);
  const directed = wanted.includes('direction');
  const drawFaces = (): Face[] => random.shuffle(Array.from({ length: FACES }, (_, symbol) => symbol)).map(symbol => ({ symbol, turn: directed ? random.int(0, 3) : 0 }));
  /** Turns don't show on a symbol without a direction. */
  const shown = (views: CubeView[]) => (directed ? views : views.map(({ top, front, right }) => ({ top: { ...top, turn: 0 }, front: { ...front, turn: 0 }, right: { ...right, turn: 0 } })));

  const shape = turnShape(random.pick([(cellsOf: Cell[]) => cellsOf, mirrorShape])(random.pick(net.nets)), random.int(0, 3));
  const frames = foldNet(shape);
  const faces = drawFaces();
  const possible = shown(viewsOf(frames, faces));
  const right = random.pick(possible);
  // Every kind of flaw is used, and the rest are drawn from the same kinds.
  const kinds = random.shuffle([...wanted, ...Array.from({ length: WRONG_OPTIONS - wanted.length }, () => random.pick(wanted))]);
  const wrong: CubeView[] = [];
  for (const kind of kinds) {
    wrong.push(
      redrawUntil(random, `a view with the ${kind} flaw`, () => {
        // Views of the same net with its symbols mixed up, so a wrong option looks like a right one.
        const view = random.pick(shown(viewsOf(frames, drawFaces())));
        const isNew = !wrong.some(other => viewKey(other) === viewKey(view));
        return isNew && flawOf(view, possible) === kind ? view : null;
      })
    );
  }
  return { prompt: { faces: shape.map((cell, i) => ({ cell, ...faces[i]! })), directed }, ...placeAnswer(random, right, wrong), rules: rulesOf([...flaws, net]) };
}
