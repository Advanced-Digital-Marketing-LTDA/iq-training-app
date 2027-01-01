import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Fold } from '#lib/server/questions/question.js';
import { draw, forAnyQuestion } from '#lib/server/testing/questions.js';
import { foldSteps, type FoldStep, type Point } from './paper.js';

const area = (shape: readonly Point[]) =>
  Math.abs(
    shape.reduce((sum, { x, y }, i) => {
      const next = shape[(i + 1) % shape.length]!;
      return sum + x * next.y - next.x * y;
    }, 0)
  ) / 2;

/** How far a point is inside a shape without dents; 0 on its edge and less outside. */
const depth = (shape: readonly Point[], { x, y }: Point) => {
  const sides = shape.map((from, i) => {
    const to = shape[(i + 1) % shape.length]!;
    return ((to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x)) / Math.hypot(to.x - from.x, to.y - from.y);
  });
  const turnsRight = sides.reduce((sum, side) => sum + side, 0) > 0 ? 1 : -1;
  return Math.min(...sides.map(side => side * turnsRight));
};

const middle = ({ x, y }: Point): Point => ({ x: x + 0.5, y: y + 0.5 });

describe('the folded paper', () => {
  it('loses what is folded over, which comes to lie on the paper that stays', async () => {
    await forAnyQuestion((level, seed) => {
      const { size, folds } = draw('paper-folding', level, seed).prompt;
      const steps = foldSteps(size, folds);
      expect(steps).toHaveLength(folds.length);
      let before = size * size;
      for (const { paper, flap, gone } of steps) {
        expect(area(gone)).toBeGreaterThan(0);
        expect(area(flap)).toBeCloseTo(area(gone));
        expect(area(paper) + area(gone)).toBeCloseTo(before);
        for (const corner of flap) expect(depth(paper, corner)).toBeGreaterThan(-1e-9);
        before = area(paper);
      }
    });
  }, 30_000);

  it('folds a part of the sheet across the fold line, so that it mirrors where it was', async () => {
    const fold = fc.record({ line: fc.constantFrom('x' as const, 'y' as const), over: fc.constantFrom<Fold['over']>('less', 'more') });
    await fc.assert(
      fc.property(fc.integer({ min: 4, max: 12 }), fold, fc.nat(100), (size, { line, over }, pick) => {
        // A fold that leaves at least half of the sheet, so that the flap lies on paper.
        const behind = Math.ceil(size / 2) - 1 + (pick % Math.floor(size / 2));
        const at = over === 'more' ? behind : size - 2 - behind;
        const [{ paper, flap, gone }] = foldSteps(size, [{ line, at, over }]) as [FoldStep];
        const place = at + 0.5;
        expect(flap).toEqual(gone.map(point => ({ ...point, [line]: 2 * place - point[line] })));
        // The flap and the paper that stays share the fold as an edge.
        for (const corners of [paper, gone, flap]) expect(corners.filter(point => Math.abs(point[line] - place) < 1e-9)).toHaveLength(2);
        expect(area(paper) + area(gone)).toBeCloseTo(size * size);
      })
    );
  });

  it('has room for every punch, and opens to holes where the answer has them', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt, options, answer } = draw('paper-folding', level, seed);
      const steps = foldSteps(prompt.size, prompt.folds);
      for (const punch of prompt.punches) expect(depth(steps.at(-1)!.paper, middle(punch))).toBeGreaterThanOrEqual(0.5 - 1e-9);
      // A hole of the answer is a punch, or it went over with one of the folds.
      const holes = options[answer]!.map(middle);
      const punched = holes.filter(hole => prompt.punches.some(punch => middle(punch).x === hole.x && middle(punch).y === hole.y));
      expect(punched).toHaveLength(prompt.punches.length);
      for (const hole of holes) if (!punched.includes(hole)) expect(steps.some(({ gone }) => depth(gone, hole) > 0)).toBe(true);
    });
  }, 30_000);
});
