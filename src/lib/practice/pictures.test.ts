import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Cell } from '#lib/server/questions/question.js';
import type { PracticeType } from '#lib/server/questions/index.js';
import type { ShownQuestion } from '#lib/server/practice/practice.js';
import { forAnyQuestion, practiceQuestion } from '#lib/server/testing/questions.js';
import FigurePicture from './FigurePicture.svelte';
import { foldSteps, type Point } from './paper.js';
import QuestionOption from './QuestionOption.svelte';
import QuestionPrompt from './QuestionPrompt.svelte';
import { sayFigure } from './words.js';

/** A question of this type the way the page gets it, with its answer kept apart. */
function shown<T extends PracticeType>(type: T, level: number, seed: number) {
  const { prompt, options, answer } = practiceQuestion(type, level, seed);
  return { question: { id: 1, type, level, prompt, options } as unknown as Extract<ShownQuestion, { type: T }>, answer };
}

const picturesOf = (html: string) => html.match(/<svg.*?<\/svg>/gs) ?? [];
const optionPicture = (question: ShownQuestion, index: number) => picturesOf(render(QuestionOption, { props: { question, index } }).body)[0]!;
const promptPictures = (question: ShownQuestion) => picturesOf(render(QuestionPrompt, { props: { question } }).body);
/** The numbers that each match of the pattern captures. */
const numbers = (html: string, pattern: RegExp) => [...html.matchAll(pattern)].map(([, ...found]) => found.map(Number));

const turned = ({ x, y }: Point, degrees: number): Point => {
  const [sin, cos] = [Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
  return { x: x * cos - y * sin, y: x * sin + y * cos };
};
const sorted = (points: readonly Point[]) => points.map(({ x, y }) => `${(Math.round(x * 100) / 100 + 0).toFixed(2)},${(Math.round(y * 100) / 100 + 0).toFixed(2)}`).sort((a, b) => a.localeCompare(b));

describe('a drawn figure', () => {
  /** What someone who looks at the picture finds in it. */
  function look(picture: string) {
    const copies = numbers(picture, /<path [^>]*translate\((\S+) (\S+)\) rotate\((\S+)\)/g);
    const shapes = new Set([...picture.matchAll(/<path d="([^"]+)"/g)].map(([, path]) => path));
    const shades = new Set(numbers(picture, /fill-opacity: ?([\d.]+)/g).flat());
    const marks = numbers(picture, /<circle cx="0" cy="-44"[^>]*rotate\((\S+)\)/g).map(([degrees]) => degrees!);
    return { places: new Set(copies.map(([x, y]) => `${x},${y}`)), angles: new Set(copies.map(([, , angle]) => angle)), shapes, shades, marks };
  }

  it('has as many copies, in one shape and shade, turned and marked as the figure says', async () => {
    const pathOf = new Map<number, string>();
    await forAnyQuestion((level, seed) => {
      const { question } = shown('grid-puzzle', level, seed);
      const drawn = [...promptPictures(question), ...question.options.map((_, index) => optionPicture(question, index))];
      const figures = [...question.prompt.figures, ...question.options];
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

  it('has its marks where the words say they are', () => {
    for (let place = 0; place < 6; place++) {
      const figure = { shape: 0, count: 1, shade: 0, angle: 0, marks: 2 ** place };
      const { x, y } = turned({ x: 0, y: -44 }, look(render(FigurePicture, { props: { figure } }).body).marks[0]!);
      const side = Math.abs(x) < 1 ? '' : ` ${x > 0 ? 'right' : 'left'}`;
      expect(sayFigure(figure)).toMatch(new RegExp(`marks at ${y < 0 ? 'top' : 'bottom'}${side}$`));
    }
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
