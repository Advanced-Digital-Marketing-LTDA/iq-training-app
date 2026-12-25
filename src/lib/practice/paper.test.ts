import { describe, expect, it } from 'vitest';
import { draw, forAnyQuestion } from '#lib/server/testing/questions.js';
import { foldSteps, type Point } from './paper.js';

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

  it('shares its new edge with the flap', () => {
    const [step] = foldSteps(6, [{ line: 'x', at: 3.5, over: 'more' }]);
    expect(step).toEqual({
      paper: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 6 }, { x: 0, y: 6 }],
      gone: [{ x: 4, y: 0 }, { x: 6, y: 0 }, { x: 6, y: 6 }, { x: 4, y: 6 }],
      flap: [{ x: 4, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 6 }, { x: 4, y: 6 }]
    });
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
