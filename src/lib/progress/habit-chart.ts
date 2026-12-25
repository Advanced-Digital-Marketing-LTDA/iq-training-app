import { PLOT, SIZE, weekAt, weekLabels } from '#lib/checks/chart.js';

const HEIGHT = 130;
const TOP = 10;
const BOTTOM = 100;
const WIDEST_BAR = 22;
/** How much of its week a bar takes up at most, so that bars never touch. */
const BAR_SHARE = 0.7;
const ROUND = 4;
/** The axis has three steps of one of these sizes. */
const STEPS = [1, 2, 3, 5, 10, 15, 20, 30, 60, 120, 240, 480];
const LINES = 3;

/** Where the bars of a habit go, on the same weeks as the chart of the checks. */
export function habitChartOf(bars: readonly { week: number; value: number }[], weeks: number) {
  const highest = Math.max(...bars.map(({ value }) => value));
  const step = STEPS.find(size => size * LINES >= highest)!;
  const width = Math.min(WIDEST_BAR, BAR_SHARE * (weekAt(1, weeks) - weekAt(0, weeks)));
  const yOf = (value: number) => BOTTOM - (value / (step * LINES)) * (BOTTOM - TOP);
  return {
    size: { width: SIZE.width, height: HEIGHT },
    plot: { left: PLOT.left, right: PLOT.right, bottom: BOTTOM },
    lines: Array.from({ length: LINES + 1 }, (_, i) => ({ value: i * step, y: yOf(i * step) })),
    weeks: weekLabels(weeks),
    bars: bars.map(({ week, value }) => {
      const [left, top] = [weekAt(week, weeks) - width / 2, yOf(value)];
      const round = Math.min(ROUND, BOTTOM - top, width / 2);
      return { left, width, path: `M${left},${BOTTOM} V${top + round} q0,${-round} ${round},${-round} h${width - 2 * round} q${round},0 ${round},${round} V${BOTTOM} Z` };
    })
  };
}
