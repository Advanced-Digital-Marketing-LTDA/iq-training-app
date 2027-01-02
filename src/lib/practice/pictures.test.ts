import * as fc from 'fast-check';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Cell } from '#lib/server/questions/question.js';
import type { QuestionType } from '#lib/server/questions/index.js';
import { type Shown, shownAs } from '#lib/server/questions/shown.js';
import { draw, forAnyQuestion } from '#lib/server/testing/questions.js';
import FigurePicture from './FigurePicture.svelte';
import { foldSteps, type Point } from './paper.js';
import QuestionOption from './QuestionOption.svelte';
import QuestionPrompt from './QuestionPrompt.svelte';
import { sayFigure, sayOption } from './words.js';

/** A question of this type the way the page gets it, with its answer kept apart. */
function shown<T extends QuestionType>(type: T, level: number, seed: number) {
  const question = draw(type, level, seed);
  return { question: shownAs(1, question), answer: question.answer };
}

const picturesOf = (html: string) => html.match(/<svg.*?<\/svg>/gs) ?? [];
const optionPicture = (question: Shown, index: number) => picturesOf(render(QuestionOption, { props: { question, index } }).body)[0]!;
const promptPictures = (question: Shown) => picturesOf(render(QuestionPrompt, { props: { question } }).body);
/** The numbers that each match of the pattern captures. */
const numbers = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map(([, ...found]) => found.map(Number));

const turned = ({ x, y }: Point, degrees: number): Point => {
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  return { x: x * cos - y * sin, y: x * sin + y * cos };
};
const sorted = (points: readonly Point[]) => points.map(({ x, y }) => `${(Math.round(x * 100) / 100 + 0).toFixed(2)},${(Math.round(y * 100) / 100 + 0).toFixed(2)}`).sort((a, b) => a.localeCompare(b));

type FigureQuestion = Extract<Shown, { type: 'grid-puzzle' | 'figure-sequence' | 'odd-one-out' }>;

describe('a drawn figure', () => {
  /** What someone who looks at the picture finds in it. */
  function look(picture: string) {
    const copies = numbers(picture, /<path [^>]*translate\((\S+) (\S+)\) rotate\((\S+)\)/g);
    const shapes = new Set([...picture.matchAll(/<path d="([^"]+)"/g)].map(([, path]) => path));
    const shades = new Set(numbers(picture, /fill-opacity: ?([\d.]+)/g).flat());
    const marks = numbers(picture, /<circle cx="0" cy="-44"[^>]*rotate\((\S+)\)/g).map(([degrees]) => degrees!);
    return { places: new Set(copies.map(([x, y]) => `${x},${y}`)), angles: new Set(copies.map(([, , angle]) => angle)), shapes, shades, marks };
  }

  it.each(['grid-puzzle', 'figure-sequence', 'odd-one-out'] as const)('of a %s has as many copies, in one shape and shade, turned and marked as the figure says', async type => {
    const pathOf = new Map<number, string>();
    await forAnyQuestion((level, seed) => {
      const question: FigureQuestion = shown(type, level, seed).question;
      const drawn = [...promptPictures(question), ...question.options.map((_, index) => optionPicture(question, index))];
      // The figures of an odd one out are its options, so they are drawn once.
      const figures = [...(type === 'odd-one-out' ? [] : question.prompt.figures), ...question.options];
      expect(drawn).toHaveLength(figures.length);
      figures.forEach(({ shape, count, shade, angle, marks }, i) => {
        const seen = look(drawn[i]!);
        expect(seen.places.size).toBe(count);
        expect([...seen.angles]).toEqual([angle * 45]);
        expect([...seen.shades]).toEqual([shade / 4]);
        expect(seen.marks.reduce((bits, degrees) => bits + 2 ** (degrees / 60), 0)).toBe(marks);
        expect(seen.shapes.size).toBe(1);
        const [path] = seen.shapes;
        expect(pathOf.get(shape) ?? path).toBe(path);
        pathOf.set(shape, path!);
      });
    });
    expect(new Set(pathOf.values()).size).toBe(5);
  }, 60_000);

  it('has its marks where the words say they are', async () => {
    const anyFigure = fc.record({ shape: fc.nat(4), count: fc.integer({ min: 1, max: 9 }), shade: fc.nat(4), angle: fc.nat(7), marks: fc.nat(5).map(place => 2 ** place) });
    await fc.assert(
      fc.property(anyFigure, figure => {
        const { x, y } = turned({ x: 0, y: -44 }, look(render(FigurePicture, { props: { figure } }).body).marks[0]!);
        const side = Math.abs(x) < 1 ? '' : ` ${x > 0 ? 'right' : 'left'}`;
        expect(sayFigure(figure)).toMatch(new RegExp(`marks at ${y < 0 ? 'top' : 'bottom'}${side}$`));
      })
    );
  });
});

describe('a drawn shape', () => {
  /** The middles of the squares as they appear, and how far the picture reaches. */
  function look(picture: string) {
    const [reach] = numbers(picture, /viewBox="-([\d.]+) /g)[0]!;
    const [[degrees, left, up]] = numbers(picture, /<g transform="rotate\((\S+)\) translate\((\S+) (\S+)\)"/g) as [[number, number, number]];
    const squares = numbers(picture, /<rect x="(\S+)" y="(\S+)" width="1" height="1"/g).map(([x, y]) => ({ x: x! + left, y: y! + up }));
    const corners = squares.flatMap(({ x, y }) => [{ x, y }, { x: x + 1, y }, { x, y: y + 1 }, { x: x + 1, y: y + 1 }]);
    return { reach: reach!, degrees, squares: squares.map(({ x, y }) => turned({ x: x + 0.5, y: y + 0.5 }, degrees)), corners: corners.map(corner => turned(corner, degrees)) };
  }

  it('fits its picture, and only the right option looks like the shape of the question turned', async () => {
    await forAnyQuestion((level, seed) => {
      const { question, answer } = shown('mental-rotation', level, seed);
      const prompt = look(promptPictures(question)[0]!);
      const options = question.options.map((_, index) => look(optionPicture(question, index)));
      for (const { reach, corners } of [prompt, ...options]) {
        expect(reach).toBe(prompt.reach);
        for (const { x, y } of corners) expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(reach + 1e-9);
      }
      expect(options.map(({ degrees }) => degrees)).toEqual(question.options.map(({ turn }) => turn * 45));
      const turns = Array.from({ length: 8 }, (_, turn) => sorted(prompt.squares.map(square => turned(square, turn * 45))).join(' '));
      expect(options.map(({ squares }) => turns.includes(sorted(squares).join(' ')))).toEqual(options.map((_, index) => index === answer));
    });
  }, 60_000);
});

describe('drawn pieces', () => {
  const squaresIn = (picture: string) => numbers(picture, /<rect x="(\S+)" y="(\S+)" width="1" height="1"/g).map(([x, y]) => ({ x: x!, y: y! }));
  const scaleOf = (picture: string) => numbers(picture, /viewBox="-([\d.]+) /g)[0]![0]!;

  it('and the shapes they could make have the squares of the question, all on one scale that fits them', async () => {
    await forAnyQuestion((level, seed) => {
      const { question } = shown('shape-assembly', level, seed);
      const pictures = [...promptPictures(question), ...question.options.map((_, index) => optionPicture(question, index))];
      expect(pictures.map(squaresIn)).toEqual([...question.prompt.pieces, ...question.options]);
      const [scale] = pictures.map(scaleOf);
      for (const picture of pictures) {
        expect(scaleOf(picture)).toBe(scale);
        const [xs, ys] = [squaresIn(picture).map(({ x }) => x), squaresIn(picture).map(({ y }) => y)];
        for (const values of [xs, ys]) expect((Math.max(...values) - Math.min(...values) + 1) / 2).toBeLessThanOrEqual(scale!);
      }
    });
  }, 60_000);
});

describe('a drawn cube', () => {
  /** The middles of the edges of a square from 0 to 1: top, right, bottom, left. */
  const EDGES = [{ x: 0.5, y: 0 }, { x: 1, y: 0.5 }, { x: 0.5, y: 1 }, { x: 0, y: 0.5 }];

  const facesOfNet = (picture: string) =>
    [...picture.matchAll(/<rect x="(\d+)" y="(\d+)"[^>]*>(?:<\/rect>)?\s*<path d="([^"]+)" transform="translate\((\S+) (\S+)\) rotate\((\d+)\)/g)].map(([, x, y, path, left, top, degrees]) => {
      expect([Number(left), Number(top)]).toEqual([Number(x) + 0.5, Number(y) + 0.5]);
      return { path: path!, turn: Number(degrees) / 90, edges: EDGES.map(edge => ({ x: edge.x + Number(x), y: edge.y + Number(y) })) };
    });
  const facesOfCube = (picture: string) =>
    [...picture.matchAll(/<g transform="matrix\(([^)]+)\)">.*?<path d="([^"]+)" transform="translate\(0.5 0.5\) rotate\((\d+)\)/gs)].map(([, matrix, path, degrees]) => {
      const [a, b, c, d, e, f] = matrix!.split(' ').map(Number) as [number, number, number, number, number, number];
      return { path: path!, turn: Number(degrees) / 90, edges: EDGES.map(({ x, y }) => ({ x: a * x + c * y + e, y: b * x + d * y + f })) };
    });
  type DrawnFace = ReturnType<typeof facesOfNet>[number];

  /** For two faces that touch, the side of each symbol that the other face is on. */
  function touching(one: DrawnFace, other: DrawnFace): [number, number] | null {
    for (const [i, a] of one.edges.entries()) for (const [j, b] of other.edges.entries()) if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) return [(i - one.turn + 4) % 4, (j - other.turn + 4) % 4];
    return null;
  }

  it('has three faces that touch, and the right one has every symbol the way the net turns it', async () => {
    let compared = 0;
    await forAnyQuestion((level, seed) => {
      const { question, answer } = shown('cube-net', level, seed);
      const net = facesOfNet(promptPictures(question)[0]!);
      expect(new Set(net.map(({ path }) => path)).size).toBe(6);
      question.options.forEach((_, index) => {
        const cube = facesOfCube(optionPicture(question, index));
        expect(cube).toHaveLength(3);
        for (const [a, b] of [[0, 1], [0, 2], [1, 2]] as const) {
          const onCube = touching(cube[a]!, cube[b]!);
          expect(onCube).not.toBeNull();
          if (index !== answer || !question.prompt.directed) continue;
          const [one, other] = [cube[a]!, cube[b]!].map(({ path }) => net.find(face => face.path === path)!) as [DrawnFace, DrawnFace];
          const onNet = touching(one, other);
          if (!onNet) continue;
          expect(onCube).toEqual(onNet);
          compared++;
        }
      });
    });
    expect(compared).toBeGreaterThan(100);
  }, 60_000);

  it('shows each symbol under its own name', async () => {
    const named = new Map<string, string>();
    await forAnyQuestion((level, seed) => {
      const { question } = shown('cube-net', level, seed);
      question.options.forEach((_, index) => {
        const names = [...sayOption(question, index).matchAll(/(?:Top|front|right): ([^;]*?)(?: turned (\d+) degrees)?(?=;|$)/g)];
        const faces = facesOfCube(optionPicture(question, index));
        expect(names).toHaveLength(3);
        names.forEach(([, name, degrees], i) => {
          expect(Number(degrees ?? 0) / 90).toBe(faces[i]!.turn);
          expect(named.get(name!) ?? faces[i]!.path).toBe(faces[i]!.path);
          named.set(name!, faces[i]!.path);
        });
      });
    });
    expect(new Set(named.values()).size).toBe(12);
  }, 60_000);
});

describe('drawn scales', () => {
  it('have as many of each symbol on each side as the words say, and ask for the weight in the unit', async () => {
    await forAnyQuestion((level, seed) => {
      const { question } = shown('balance-puzzle', level, seed);
      const html = render(QuestionPrompt, { props: { question } }).body;
      const groups = [...html.matchAll(/<span class="weights[^"]*"[^>]*>(.*?)<\/span>/gs)].map(([, group]) => [...group!.matchAll(/<path d="([^"]+)"/g)].map(([, path]) => path!));
      const said = [...html.matchAll(/<span class="sr-only[^"]*">(.*?)<\/span>/gs)].flatMap(([, words]) => words!.split(' weigh the same as '));
      const { scales, unit, weigh } = question.prompt;
      const asked = [...scales.flatMap(({ left, right }) => [left, right]), [unit], weigh];
      expect(groups).toHaveLength(asked.length);
      const pathOf = new Map(asked.flatMap((symbols, i) => symbols.map((symbol, j) => [symbol, groups[i]![j]!] as const)));
      expect(new Set(pathOf.values()).size).toBe(pathOf.size);
      expect(groups).toEqual(asked.map(symbols => symbols.map(symbol => pathOf.get(symbol))));
      const counts = (symbols: readonly number[]) => [...Map.groupBy(symbols, symbol => symbol).values()].map(({ length }) => length);
      expect(said.map(words => [...words.matchAll(/(\d+) × /g)].map(([, count]) => Number(count)))).toEqual(asked.map(counts));
    });
  }, 60_000);
});

describe('drawn paper', () => {
  const holesIn = (picture: string): Cell[] => numbers(picture, /<circle cx="(\S+)" cy="(\S+)" r="0.3"/g).map(([x, y]) => ({ x: x! - 0.5, y: y! - 0.5 }));
  const partsIn = (picture: string, name: string) => [...picture.matchAll(new RegExp(`<polygon points="([^"]*)" class="${name}`, 'g'))].map(([, points]) => points);
  const outline = (points: readonly Point[]) => points.map(({ x, y }) => `${x},${y}`).join(' ');

  it('shows each fold, then the punches, and the holes of each option', async () => {
    await forAnyQuestion((level, seed) => {
      const { question } = shown('paper-folding', level, seed);
      const { size, folds, punches } = question.prompt;
      const pictures = promptPictures(question);
      const punched = pictures.pop()!;
      const steps = foldSteps(size, folds);
      expect(pictures).toHaveLength(folds.length);
      pictures.forEach((picture, i) => {
        const { paper, flap, gone } = steps[i]!;
        expect([partsIn(picture, 'paper'), partsIn(picture, 'flap'), partsIn(picture, 'gone')]).toEqual([[outline(paper)], [outline(flap)], [outline(gone)]]);
        expect(holesIn(picture)).toEqual([]);
      });
      expect(partsIn(punched, 'paper')).toEqual([outline(steps.at(-1)!.paper)]);
      expect(holesIn(punched)).toEqual(punches);
      question.options.forEach((holes, index) => expect(holesIn(optionPicture(question, index))).toEqual(holes));
    });
  }, 60_000);
});
