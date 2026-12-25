import * as fc from 'fast-check';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { SIZE } from './chart.js';
import TrendChart from './TrendChart.svelte';

const anyPoints = fc.tuple(fc.integer({ min: -90, max: 90 }), fc.integer({ min: 1, max: 80 }), fc.integer({ min: 1, max: 80 })).map(([points, below, above]) => ({ points, low: points - below, high: points + above }));
const anyTrend = fc
  .tuple(fc.uniqueArray(fc.integer({ min: 1, max: 200 }), { maxLength: 50 }), fc.array(anyPoints, { minLength: 51, maxLength: 51 }), anyPoints)
  .map(([later, points, gain]) => {
    const weeks = [0, ...later.sort((a, b) => a - b)];
    return { gain: weeks.length === 1 ? null : gain, checks: weeks.map((week, i) => ({ week, ...points[i]! })) };
  });

const number = (tag: string, name: string) => Number(new RegExp(` ${name}="([^"]+)"`).exec(tag)![1]);

describe('the chart of the trend', () => {
  it('puts every check, its range and the trend where the axes say they are', async () => {
    await fc.assert(
      fc.property(anyTrend, trend => {
        const html = render(TrendChart, { props: { trend } }).body;
        const labels = [...html.matchAll(/<text x="([^"]+)" y="([^"]+)" text-anchor="(end|middle)"[^>]*>([+−]?\d+)<\/text>/g)].map(([, x, y, anchor, said]) => ({ x: Number(x), y: Number(y), isPoints: anchor === 'end', value: Number(said!.replace('−', '-')) }));
        const points = labels.filter(({ isPoints }) => isPoints);
        const weeks = labels.filter(({ isPoints }) => !isPoints);
        /** Reads a place off an axis from its first and last label. A points label stands 4 below its line. */
        const readPoints = (y: number) => points[0]!.value + ((y + 4 - points[0]!.y) / (points.at(-1)!.y - points[0]!.y)) * (points.at(-1)!.value - points[0]!.value);
        const readWeek = (x: number) => weeks[0]!.value + ((x - weeks[0]!.x) / (weeks.at(-1)!.x - weeks[0]!.x)) * (weeks.at(-1)!.value - weeks[0]!.value);

        const ranges = html.match(/<line [^>]*class="range[^>]*>/g)!;
        const dots = html.match(/<circle [^>]*>/g)!;
        expect(dots).toHaveLength(trend.checks.length);
        trend.checks.forEach(({ week, points: at, low, high }, i) => {
          expect(readWeek(number(dots[i]!, 'cx'))).toBeCloseTo(week);
          expect(readPoints(number(dots[i]!, 'cy'))).toBeCloseTo(at);
          expect([number(ranges[i]!, 'y1'), number(ranges[i]!, 'y2')].map(y => Math.round(readPoints(y)) + 0)).toEqual([low, high]);
          for (const y of [number(ranges[i]!, 'y1'), number(ranges[i]!, 'y2')]) expect(y >= 0 && y <= SIZE.height).toBe(true);
        });
        const line = /<line [^>]*class="trend[^>]*>/.exec(html)?.[0];
        expect(line === undefined).toBe(trend.gain === null);
        if (line && trend.gain) {
          expect(readWeek(number(line, 'x1'))).toBeCloseTo(0);
          expect(readPoints(number(line, 'y1'))).toBeCloseTo(0);
          expect(readWeek(number(line, 'x2'))).toBeCloseTo(trend.checks.at(-1)!.week);
          expect(readPoints(number(line, 'y2'))).toBeCloseTo(trend.gain.points);
        }
        expect(points.map(({ value }) => value)).toContain(0);
        expect(points.length).toBeLessThanOrEqual(10);
        // The lines are as close together as they can be without crowding the chart, and spread over most of it.
        const span = Math.max(0, ...trend.checks.map(({ high }) => high)) - Math.min(0, ...trend.checks.map(({ low }) => low));
        expect(points[1]!.value - points[0]!.value).toBe([10, 20].find(step => span / step <= 6) ?? 50);
        expect(points[0]!.y - points.at(-1)!.y).toBeGreaterThan(SIZE.height * 0.8);
        expect(weeks.at(-1)!.x - weeks[0]!.x).toBeGreaterThan(SIZE.width * 0.7);
        expect(weeks[0]!.x).toBeGreaterThan(points[0]!.x + 20);
        expect(weeks.at(-1)!.value).toBeGreaterThanOrEqual(12);
        for (const { x } of weeks) expect(x).toBeLessThan(SIZE.width);
        // Two digits need about 16.
        expect(weeks[1]!.x - weeks[0]!.x).toBeGreaterThan(30);
      })
    );
  });
});
