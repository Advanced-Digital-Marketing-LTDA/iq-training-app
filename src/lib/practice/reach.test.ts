import { expect, it } from 'vitest';
import { shownAs } from '#lib/server/questions/shown.js';
import { draw, forAnyQuestion } from '#lib/server/testing/questions.js';
import { reachOf } from './reach.js';

it('the pictures of a mental rotation question reach from the middle to the corner of the largest box around a shape, and no further', async () => {
  await forAnyQuestion((level, seed) => {
    const question = draw('mental-rotation', level, seed);
    const reach = reachOf(shownAs(1, question));
    const corners = [question.prompt, ...question.options].map(({ cells }) => {
      const [xs, ys] = [cells.map(({ x }) => x), cells.map(({ y }) => y)];
      const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs) + 1, Math.min(...ys), Math.max(...ys) + 1];
      return Math.hypot(right - (left + right) / 2, bottom - (top + bottom) / 2);
    });
    expect(Math.max(...corners)).toBeCloseTo(reach);
  });
});
