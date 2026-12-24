import { describe, expect, it } from 'vitest';
import { cannotBeGuessed, draw, forAnyQuestion, levels } from '../testing/questions.js';
import type { Question } from './index.js';

// These tests solve each question their own way, with points in space and full searches, and share no rule code with the app.
type Cell = { x: number; y: number };
type Point = [number, number];
const SEEDS = 60;


const key = ({ x, y }: Cell) => `${x},${y}`;
const connected = (cells: Cell[]) => {
  const left = new Set(cells.map(key));
  const visit = ({ x, y }: Cell) => {
    if (left.delete(key({ x, y }))) for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0]] as Point[]) visit({ x: x + dx, y: y + dy });
  };
  visit(cells[0]!);
  return left.size === 0;
};
/** Corner to corner size, from the middle of the outermost squares. */
const spread = (cells: Cell[]) => Math.max(...cells.map(({ x }) => x)) - Math.min(...cells.map(({ x }) => x)) + Math.max(...cells.map(({ y }) => y)) - Math.min(...cells.map(({ y }) => y));

describe('mental-rotation', () => {
  /** The middles of the squares, measured from the middle of the shape, turned clockwise by eighths of a circle. */
  function placed(cells: Cell[], turn: number, mirrored = false): Point[] {
    const middle = [cells.reduce((sum, { x }) => sum + x, 0) / cells.length, cells.reduce((sum, { y }) => sum + y, 0) / cells.length] as const;
    const angle = (turn * Math.PI) / 4;
    return cells.map(({ x, y }) => {
      const [dx, dy] = [(mirrored ? -1 : 1) * (x - middle[0]), y - middle[1]];
      return [dx * Math.cos(angle) - dy * Math.sin(angle), dx * Math.sin(angle) + dy * Math.cos(angle)];
    });
  }
  const samePlaces = (a: Point[], b: Point[]) => a.length === b.length && a.every(([x, y]) => b.some(([u, v]) => Math.hypot(x - u, y - v) < 1e-6));
  const turnsInto = (cells: Cell[], target: Point[], mirrored = false) => Array.from({ length: 8 }, (_, turn) => turn).filter(turn => samePlaces(placed(cells, turn, mirrored), target));

  /** The most squares two shapes can share when one is laid on the other, turned or flipped as needed. */
  const common = (a: Cell[], b: Cell[]) => {
    const turned = [0, 1, 2, 3].flatMap(quarters => [1, -1].map(flip => a.map(({ x, y }) => Array.from({ length: quarters }).reduce<Cell>(cell => ({ x: -cell.y, y: cell.x }), { x: flip * x, y }))));
    return Math.max(...turned.map(cells => {
      // How many squares each shift lays on a square of the other shape.
      const shifts = new Map<string, number>();
      for (const from of cells) for (const to of b) shifts.set(key({ x: to.x - from.x, y: to.y - from.y }), (shifts.get(key({ x: to.x - from.x, y: to.y - from.y })) ?? 0) + 1);
      return Math.max(...shifts.values());
    }));
  };

  it('has one option that is the shape turned, and a mirror image of it that is not accepted', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt, options, answer } = draw('mental-rotation', level, seed);
      const targets = options.map(({ cells, turn }) => placed(cells, turn));
      const name = `level ${level} seed ${seed}`;
      expect(options, name).toHaveLength(6);
      expect(targets.flatMap((target, i) => (turnsInto(prompt.cells, target).length > 0 ? [i] : [])), name).toEqual([answer]);
      expect(targets.filter(target => turnsInto(prompt.cells, target, true).length > 0), name).toHaveLength(1);
      // Every option has its own mirror image among the others.
      for (const option of options) expect(targets.filter(target => turnsInto(option.cells, target, true).length > 0), name).toHaveLength(1);
      // The browser gets the squares, so the right ones are not listed as they are in the question.
      expect(options.map(({ cells }) => cells), name).not.toContainEqual(prompt.cells);
      for (const { cells } of options) expect(connected(cells) && cells.length === prompt.cells.length, name).toBe(true);
    });
  }, 60_000);

  it('grows harder by bigger shapes, slanted turns and closer wrong shapes, which add up to the level', () => {
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt, options, answer, rules } = draw('mental-rotation', level, seed);
        const names = rules.map(({ rule }) => rule);
        const turn = turnsInto(prompt.cells, placed(options[answer]!.cells, options[answer]!.turn))[0]!;
        const slanted = turn % 2 === 1;
        const near = options.every(({ cells }) => common(prompt.cells, cells) >= prompt.cells.length - 2);
        expect(turn, `level ${level} seed ${seed}`).not.toBe(0);
        expect(names.includes('slant')).toBe(slanted);
        expect(names.includes('turn')).toBe(!slanted);
        expect(names.filter(name => name === 'extra-square')).toHaveLength(prompt.cells.length - 5);
        if (names.includes('near')) expect(near).toBe(true);
        expect((slanted ? 3 : 1) + (names.includes('near') ? 2 : 0) + prompt.cells.length - 5).toBe(level);
      }
    }
  }, 60_000);

  it.each(levels)('cannot be guessed by picking the shape most like the others at level %i', level => {
    const alike = ({ cells }: { cells: Cell[] }, options: { cells: Cell[] }[]) => options.filter(other => common(cells, other.cells) >= cells.length - 1).length;
    cannotBeGuessed('mental-rotation', level, { 'most alike': alike, 'least alike': (option, options) => -alike(option, options) }, 0.32);
  }, 60_000);
});

describe('paper-folding', () => {
  const SIZE = 6;
  type Folded = Extract<Question, { type: 'paper-folding' }>['prompt'];
  const all = Array.from({ length: SIZE * SIZE }, (_, i) => ({ x: i % SIZE, y: Math.floor(i / SIZE) }));
  const along = { x: ({ x }: Cell) => x, y: ({ y }: Cell) => y, 'x+y': ({ x, y }: Cell) => x + y, 'x-y': ({ x, y }: Cell) => x - y };
  /** The place directly across the fold line. */
  function across({ x, y }: Cell, { line, at }: Folded['folds'][number]): Cell {
    if (line === 'x') return { x: 2 * at - x, y };
    if (line === 'y') return { x, y: 2 * at - y };
    return line === 'x+y' ? { x: at - y, y: at - x } : { x: y + at, y: x - at };
  }
  const moves = (cell: Cell, { line, at, over }: Folded['folds'][number]) => (over === 'more' ? along[line](cell) > at : along[line](cell) < at);

  /** Opens the paper one fold at a time. Every hole also goes through the paper that lay across the fold. */
  function open({ folds, punches }: Folded, name = '') {
    const outlines = [new Set(all.map(key))];
    for (const fold of folds) {
      const paper = outlines.at(-1)!;
      const flat = all.filter(cell => paper.has(key(cell)));
      const moving = flat.filter(cell => moves(cell, fold));
      expect(moving.length, name).toBeGreaterThan(0);
      const staying = new Set(flat.filter(cell => !moves(cell, fold)).map(key));
      for (const cell of moving) expect(staying.has(key(across(cell, fold))), `${name}: folded paper lands on paper`).toBe(true);
      outlines.push(staying);
    }
    for (const punch of punches) expect(outlines.at(-1)!.has(key(punch)), `${name}: punched through paper`).toBe(true);
    const opened: number[] = [];
    let holes = punches;
    for (let i = folds.length - 1; i >= 0; i--) {
      const mirrored = holes.map(hole => across(hole, folds[i]!)).filter(cell => moves(cell, folds[i]!) && outlines[i]!.has(key(cell)));
      opened.push(mirrored.length);
      // A hole on a diagonal fold would tear the crease.
      for (const hole of holes) expect(key(across(hole, folds[i]!)), `${name}: hole on a crease`).not.toBe(key(hole));
      holes = [...holes, ...mirrored];
    }
    return { holes: new Set(holes.map(key)), opened };
  }

  it('has one option with the holes that opening the paper leaves', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt, options, answer } = draw('paper-folding', level, seed);
      const name = `level ${level} seed ${seed}`;
      const { holes, opened } = open(prompt, name);
      expect(options, name).toHaveLength(6);
      const sets = options.map(option => new Set(option.map(key)));
      expect(sets.flatMap((set, i) => (set.size === holes.size && [...set].every(cell => holes.has(cell)) ? [i] : [])), name).toEqual([answer]);
      // Every fold matters: some hole goes through the paper it moved.
      for (const count of opened) expect(count, name).toBeGreaterThan(0);
      // The punched places are holes in every option, so they rule none out.
      for (const set of sets) for (const punch of prompt.punches) expect(set.has(key(punch)), name).toBe(true);
    });
  }, 60_000);

  it('lays paper on paper only, also where a crease leaves half a square', async () => {
    /** The middles of the four triangles between a square's diagonals. A crease never cuts one. */
    const triangles = ({ x, y }: Cell) => ([[0, 1], [1, 0], [0, -1], [-1, 0]] as Point[]).map(([dx, dy]) => ({ x: x + dx / 3, y: y + dy / 3 }));
    const place = ({ x, y }: Cell) => `${Math.round(3 * x)},${Math.round(3 * y)}`;
    await forAnyQuestion((level, seed) => {
      let paper = all.flatMap(triangles);
      for (const fold of draw('paper-folding', level, seed).prompt.folds) {
        const staying = paper.filter(point => !moves(point, fold));
        const under = new Set(staying.map(place));
        for (const point of paper.filter(point => moves(point, fold))) expect(under.has(place(across(point, fold))), `level ${level} seed ${seed}`).toBe(true);
        paper = staying;
      }
    });
  }, 60_000);

  it('names each fold and extra hole, which add up to the level', () => {
    const costs: Record<string, number> = { straight: 1, corner: 3, 'extra-hole': 1 };
    const used = new Set<string>();
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt, rules } = draw('paper-folding', level, seed);
        const kinds = prompt.folds.map(({ line }) => (line === 'x' || line === 'y' ? 'straight' : 'corner'));
        const names = [...kinds, ...prompt.punches.slice(1).map(() => 'extra-hole')];
        expect(rules.map(({ rule }) => rule), `level ${level} seed ${seed}`).toEqual(names);
        expect(names.reduce((sum, name) => sum + costs[name]!, 0)).toBe(level);
        for (const name of names) used.add(name);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
  }, 60_000);

  it.each(levels)('cannot be guessed from the options alone at level %i', level => {
    const shared = (option: Cell[], options: Cell[][]) => options.flat().filter(cell => option.some(other => key(other) === key(cell))).length / option.length;
    const last = SIZE - 1;
    const mirrors: ((cell: Cell) => Cell)[] = [({ x, y }) => ({ x: last - x, y }), ({ x, y }) => ({ x, y: last - y }), ({ x, y }) => ({ x: y, y: x }), ({ x, y }) => ({ x: last - y, y: last - x })];
    const symmetry = (option: Cell[]) => mirrors.filter(mirror => option.every(cell => option.some(other => key(other) === key(mirror(cell))))).length;
    const beside = (option: Cell[]) => option.filter(({ x, y }) => option.some(other => Math.abs(other.x - x) + Math.abs(other.y - y) === 1)).length / option.length;
    const cornerwise = (option: Cell[]) => option.filter(({ x, y }) => option.some(other => Math.abs(other.x - x) === 1 && Math.abs(other.y - y) === 1)).length / option.length;
    const centred = (option: Cell[]) => mirrors.slice(0, 2).filter(mirror => option.every(cell => option.some(other => key(other) === key(mirror(cell))))).length;
    cannotBeGuessed('paper-folding', level, { 'fewest side by side': option => -beside(option), 'most side by side': beside, 'most cornerwise': option => cornerwise(option) - beside(option), centred, 'most symmetrical': symmetry, 'least symmetrical': option => -symmetry(option), 'most holes': option => option.length, 'fewest holes': option => -option.length, 'most common holes': shared, 'rarest holes': (option, options) => -shared(option, options) }, 0.32);
  }, 60_000);
});

describe('cube-net', () => {
  type Net = Extract<Question, { type: 'cube-net' }>['prompt'];
  type View = Extract<Question, { type: 'cube-net' }>['options'][number];
  type Vector = [number, number, number];
  const minus = (a: Vector, b: Vector): Vector => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const same = (a: Vector, b: Vector) => a.every((value, i) => Math.abs(value - b[i]!) < 1e-6);
  /** Turns a point a quarter circle about the line through `on` in the direction `axis`. */
  function hinge(point: Vector, on: Vector, axis: Vector): Vector {
    const p = minus(point, on);
    const dot = p[0] * axis[0] + p[1] * axis[1] + p[2] * axis[2];
    const cross: Vector = [axis[1] * p[2] - axis[2] * p[1], axis[2] * p[0] - axis[0] * p[2], axis[0] * p[1] - axis[1] * p[0]];
    return [0, 1, 2].map(i => on[i]! + axis[i]! * dot + cross[i]!) as Vector;
  }

  /** Folds the net like paper: each square and everything beyond it swings back a quarter circle about the edge it hangs from. Gives the middle of each square and of its top edge as printed. */
  function fold({ faces }: Net) {
    const at = new Map(faces.map(face => [key(face.cell), face]));
    const folded: { symbol: number; middle: Vector; top: Vector }[] = [];
    const visit = (cell: Cell, from: string, hinges: { on: Vector; axis: Vector }[]) => {
      const face = at.get(key(cell));
      if (!face) return;
      at.delete(key(cell));
      const flat: Vector = [cell.x, -cell.y, 0];
      const up = ([[0, 0.5], [0.5, 0], [0, -0.5], [-0.5, 0]] as Point[])[face.turn]!;
      // The hinge nearest the square turns first.
      const settle = (point: Vector) => hinges.reduceRight((moved, { on, axis }) => hinge(moved, on, axis), point);
      folded.push({ symbol: face.symbol, middle: settle(flat), top: settle([flat[0] + up[0], flat[1] + up[1], 0]) });
      const neighbours: { dx: number; dy: number; axis: Vector }[] = [
        { dx: 1, dy: 0, axis: [0, 1, 0] },
        { dx: -1, dy: 0, axis: [0, -1, 0] },
        { dx: 0, dy: -1, axis: [-1, 0, 0] },
        { dx: 0, dy: 1, axis: [1, 0, 0] }
      ];
      for (const { dx, dy, axis } of neighbours) {
        visit({ x: cell.x + dx, y: cell.y + dy }, key(cell), [...hinges, { on: [cell.x + dx / 2, -(cell.y + dy / 2), 0], axis }]);
      }
    };
    visit(faces[0]!.cell, '', []);
    const centre = [0, 1, 2].map(i => folded.reduce((sum, { middle }) => sum + middle[i]!, 0) / 6) as Vector;
    return folded.map(({ symbol, middle, top }) => ({ symbol, out: minus(middle, centre).map(value => value * 2) as Vector, up: minus(top, middle).map(value => value * 2) as Vector }));
  }

  const cross = (a: Vector, b: Vector): Vector => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const back = (a: Vector): Vector => [-a[0], -a[1], -a[2]];
  /** Every way the folded cube can be held with its top, front and right faces showing. */
  function views(net: Net): View[] {
    const cube = fold(net);
    const directions = cube.map(({ out }) => out);
    return directions.flatMap(up =>
      directions.filter(front => Math.abs(front[0] * up[0] + front[1] * up[1] + front[2] * up[2]) < 1e-6).map(front => {
        const right = cross(up, front);
        const show = (out: Vector, screenUp: Vector, screenRight: Vector) => {
          const face = cube.find(other => same(other.out, out))!;
          return { symbol: face.symbol, turn: [screenUp, screenRight, back(screenUp), back(screenRight)].findIndex(way => same(way, face.up)) };
        };
        return { top: show(up, back(front), right), front: show(front, up, right), right: show(right, up, back(front)) };
      })
    );
  }
  /** The view when no symbol has a direction. */
  const plain = ({ top, front, right }: View): View => ({ top: { ...top, turn: 0 }, front: { ...front, turn: 0 }, right: { ...right, turn: 0 } });
  const text = ({ top, front, right }: View) => [top, front, right].map(({ symbol, turn }) => `${symbol}/${turn}`).join(' ');

  /** The views, as three symbols, of each of the 30 cubes that six symbols can make. Faces 0 and 5, 1 and 4, and 2 and 3 are opposite. */
  const CUBES = (() => {
    const corners = [[0, 1, 2], [0, 2, 4], [0, 4, 3], [0, 3, 1], [5, 2, 1], [5, 4, 2], [5, 3, 4], [5, 1, 3]];
    const orders = (symbols: number[]): number[][] => (symbols.length === 0 ? [[]] : symbols.flatMap((symbol, i) => orders(symbols.toSpliced(i, 1)).map(rest => [symbol, ...rest])));
    const cubes = orders([0, 1, 2, 3, 4, 5]).map(symbols => corners.flatMap(([a, b, c]) => [[a, b, c], [b, c, a], [c, a, b]]).map(corner => corner.map(face => symbols[face!]).join()).sort());
    return [...new Map(cubes.map(views => [views.join(' '), new Set(views)])).values()];
  })();

  it('has one option that the folded net can show', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt, options, answer } = draw('cube-net', level, seed);
      const name = `level ${level} seed ${seed}`;
      expect(new Set(fold(prompt).map(({ out }) => out.map(value => Math.round(value)).join())).size, `${name}: six different sides`).toBe(6);
      const all = views(prompt);
      expect(new Set(all.map(text)).size, name).toBe(24);
      const possible = new Set(all.map(view => text(prompt.directed ? view : plain(view))));
      expect(options, name).toHaveLength(6);
      expect(options.flatMap((option, i) => (possible.has(text(option)) ? [i] : [])), name).toEqual([answer]);
    });
  }, 60_000);

  it('is wrong in the ways it names, which add up to the level with the net', () => {
    const used = new Set<string>();
    const costs: Record<string, number> = { opposite: 1, order: 3, direction: 5, staggered: 1, stairs: 2 };
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt, options, answer, rules } = draw('cube-net', level, seed);
        const possible = views(prompt);
        const cube = fold(prompt);
        const symbols = ({ top, front, right }: View) => [top.symbol, front.symbol, right.symbol];
        const wrong = options.filter((_, i) => i !== answer).map(option => {
          if (possible.some(view => symbols(view).join() === symbols(option).join())) return 'direction';
          if (possible.some(view => symbols(view).sort().join() === symbols(option).sort().join())) return 'order';
          const sides = symbols(option).map(symbol => cube.find(face => face.symbol === symbol)!.out);
          expect(sides.some(side => sides.some(other => same(side, back(other)))), `level ${level} seed ${seed}: two opposite faces`).toBe(true);
          return 'opposite';
        });
        const row = Math.max(...prompt.faces.map(({ cell }) => Math.max(prompt.faces.filter(face => face.cell.x === cell.x).length, prompt.faces.filter(face => face.cell.y === cell.y).length)));
        const [width, height] = [Math.max(...prompt.faces.map(({ cell }) => cell.x)) + 1, Math.max(...prompt.faces.map(({ cell }) => cell.y)) + 1];
        const net = row === 4 ? [] : [row === 2 || Math.min(width, height) === 2 ? 'stairs' : 'staggered'];
        const names = rules.map(({ rule }) => rule);
        expect([...names].sort(), `level ${level} seed ${seed}`).toEqual([...new Set([...wrong, ...net])].sort());
        expect(names.reduce((sum, name) => sum + costs[name]!, 0)).toBe(level);
        const turned = [...prompt.faces, ...options.flatMap(({ top, front, right }) => [top, front, right])].some(({ turn }) => turn !== 0);
        // Symbols only have a direction when it can tell the options apart.
        expect(turned && !names.includes('direction')).toBe(false);
        expect(prompt.directed).toBe(names.includes('direction'));
        for (const name of names) used.add(name);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
  }, 60_000);

  it.each(levels)('cannot be guessed from the options alone at level %i', level => {
    const symbolsOf = ({ top, front, right }: View) => [top.symbol, front.symbol, right.symbol];
    const alike = (option: View, options: View[]) => options.flatMap(symbolsOf).filter(symbol => symbolsOf(option).includes(symbol)).length;
    const threes = (option: View, options: View[]) => options.filter(other => symbolsOf(other).sort().join() === symbolsOf(option).sort().join()).length;
    /** The most other options that some cube shows without being able to show this one. */
    const oddOneOut = (option: View, options: View[]) => Math.max(...CUBES.filter(cube => !cube.has(symbolsOf(option).join())).map(cube => options.filter(other => cube.has(symbolsOf(other).join())).length));
    cannotBeGuessed('cube-net', level, { 'odd one out': oddOneOut, 'fits the others': (option, options) => -oddOneOut(option, options), 'commonest symbols': alike, 'rarest symbols': (option, options) => -alike(option, options), 'repeated three': threes, 'lone three': (option, options) => -threes(option, options) }, 0.32);
  }, 60_000);
});

describe('shape-assembly', () => {
  /** The piece in all four directions, with its first square at 0,0 in reading order. */
  const turned = (cells: Cell[]) =>
    [0, 1, 2, 3].map(times => {
      let turnedCells = cells;
      for (let i = 0; i < times; i++) turnedCells = turnedCells.map(({ x, y }) => ({ x: -y, y: x }));
      return turnedCells;
    });
  /** Whether the pieces cover the shape: places them one after another, anywhere they fit. */
  function covers(shape: Cell[], pieces: Cell[][]): boolean {
    const free = new Set(shape.map(key));
    const place = (i: number): boolean => {
      if (i === pieces.length) return free.size === 0;
      return turned(pieces[i]!).some(piece =>
        [...free].some(start => {
          const [x, y] = start.split(',').map(Number) as Point;
          const spots = piece.map(cell => key({ x: x + cell.x - piece[0]!.x, y: y + cell.y - piece[0]!.y }));
          if (!spots.every(spot => free.has(spot))) return false;
          for (const spot of spots) free.delete(spot);
          const done = place(i + 1);
          for (const spot of spots) free.add(spot);
          return done;
        })
      );
    };
    return place(0);
  }
  /** The same search without turning any piece. */
  const fitsAsShown = (shape: Cell[], pieces: Cell[][]) => {
    const search = (free: Set<string>, i: number): boolean =>
      i === pieces.length ||
      [...free].some(start => {
        const [x, y] = start.split(',').map(Number) as Point;
        const spots = pieces[i]!.map(cell => key({ x: x + cell.x - pieces[i]![0]!.x, y: y + cell.y - pieces[i]![0]!.y }));
        return spots.every(spot => free.has(spot)) && search(new Set([...free].filter(spot => !spots.includes(spot))), i + 1);
      });
    return search(new Set(shape.map(key)), 0);
  };

  it('has one option that the pieces make without flipping any', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt, options, answer } = draw('shape-assembly', level, seed);
      const name = `level ${level} seed ${seed}`;
      const size = prompt.pieces.reduce((sum, piece) => sum + piece.length, 0);
      expect(options, name).toHaveLength(6);
      for (const option of options) expect(option.length === size && connected(option) && new Set(option.map(key)).size === size, name).toBe(true);
      for (const piece of prompt.pieces) expect(connected(piece), name).toBe(true);
      expect(options.flatMap((option, i) => (covers(option, prompt.pieces) ? [i] : [])), name).toEqual([answer]);
    });
  }, 60_000);

  it('grows harder by more pieces, bigger pieces and turned pieces, which add up to the level', () => {
    const sizes: Record<number, { cost: number; squares: number }> = { 2: { cost: 1, squares: 8 }, 3: { cost: 3, squares: 12 }, 4: { cost: 5, squares: 12 } };
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt, options, answer, rules } = draw('shape-assembly', level, seed);
        const names = rules.map(({ rule }) => rule);
        const { cost, squares } = sizes[prompt.pieces.length]!;
        const extra = prompt.pieces.flat().length - squares;
        expect(names.filter(name => name === 'extra-square'), `level ${level} seed ${seed}`).toHaveLength(extra);
        expect(names).toContain(`${{ 2: 'two', 3: 'three', 4: 'four' }[prompt.pieces.length]}-pieces`);
        expect(names.includes('turned')).toBe(!fitsAsShown(options[answer]!, prompt.pieces));
        expect(cost + extra + (names.includes('turned') ? 2 : 0)).toBe(level);
      }
    }
  }, 60_000);

  it.each(levels)('cannot be guessed from the options alone at level %i', level => {
    cannotBeGuessed('shape-assembly', level, { 'most compact': option => -spread(option), 'most spread out': spread }, 0.32);
  }, 60_000);
});
