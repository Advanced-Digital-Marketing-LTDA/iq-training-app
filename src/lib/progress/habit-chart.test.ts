import * as fc from 'fast-check';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { chartOf, SIZE } from '#lib/checks/chart.js';
import { readHabitChart } from '#lib/server/testing/habit-chart.js';
import HabitChart from './HabitChart.svelte';

const draw = (bars: { week: number; value: number }[], weeks: number) => readHabitChart(render(HabitChart, { props: { title: 'Sleep', weeks, bars: bars.map(bar => ({ ...bar, said: `${bar.week}` })) } }).body);
const anyChart = fc
  .integer({ min: 12, max: 60 })
  .chain(weeks => fc.tuple(fc.constant(weeks), fc.uniqueArray(fc.record({ week: fc.integer({ min: 0, max: weeks }), value: fc.double({ min: 0, max: 1440, noNaN: true }) }), { selector: ({ week }) => week, minLength: 1 })));

describe('the chart of a habit', () => {
  it('has a bar as high as each value, under the check of the same week', async () => {
    await fc.assert(
      fc.property(anyChart, ([weeks, bars]) => {
        const { axis, weeks: labels, bars: drawn, lines, width, height } = draw(bars, weeks);
        const checks = chartOf({ gain: null, checks: [...bars.map(({ week }) => week), weeks].map(week => ({ week, points: 0, low: -1, high: 1 })) });
        const chartWidth = checks.checks.at(-1)!.x - chartOf({ gain: null, checks: [{ week: 0, points: 0, low: -1, high: 1 }] }).checks[0]!.x;
        expect(labels).toEqual(checks.weeks.map(({ week, x }) => ({ x, value: week })));
        expect(drawn).toHaveLength(bars.length);
        drawn.forEach(({ left, right, value, isOnAxis, isEven }, i) => {
          expect((left + right) / 2).toBeCloseTo(checks.checks[i]!.x);
          // Bars of neighbouring weeks never touch, and are no wider than in a short program.
          expect(right - left).toBeLessThan((chartWidth / weeks) * 0.9);
          expect(right - left).toBeLessThanOrEqual(22.001);
          expect(right - left).toBeGreaterThan(Math.min(20, (chartWidth / weeks) * 0.6));
          expect(value).toBeCloseTo(bars[i]!.value, 4);
          expect([isOnAxis, isEven]).toEqual([true, true]);
        });
        expect(axis).toHaveLength(4);
        expect(axis[0]!.value).toBe(0);
        expect(lines).toEqual(axis.map(({ y }) => ({ from: checks.plot.left, to: checks.plot.right, y })));
        for (const { y } of axis) expect(y > 0 && y < height).toBe(true);
        expect(axis[0]!.y - axis.at(-1)!.y).toBeGreaterThan(height * 0.6);
        expect(width).toBe(SIZE.width);
      })
    );
  });

  it('reaches no higher than it has to, in three steps of whole numbers', async () => {
    const highest = fc.oneof(fc.double({ min: 0, max: 1440, noNaN: true }), fc.nat(1440));
    const topOf = (value: number) => {
      const values = draw([{ week: 0, value }, { week: 1, value: 0 }], 12).axis.map(line => line.value);
      expect(values).toEqual([0, 1, 2, 3].map(i => i * values[1]!));
      expect(Number.isInteger(values[1])).toBe(true);
      return values[3]!;
    };
    await fc.assert(
      fc.property(highest, highest, (one, other) => {
        const top = topOf(one);
        expect(top).toBeGreaterThanOrEqual(one);
        expect(top).toBeLessThanOrEqual(Math.max(3, one * 2));
        // A value right at the top needs no longer axis, and a higher one never gets a shorter one.
        expect(topOf(top)).toBe(top);
        expect(topOf(Math.max(one, other))).toBeGreaterThanOrEqual(top);
      })
    );
  });
});
