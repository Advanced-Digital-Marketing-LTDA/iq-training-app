/** What the drawing of a habit chart says: its axes, and each bar as the lines of its path go. */
export function readHabitChart(html: string) {
  const labels = [...html.matchAll(/<text x="([^"]+)" y="([^"]+)" text-anchor="(end|middle)"[^>]*>([\d.]+)</g)].map(([, x, y, anchor, value]) => ({ x: Number(x), y: Number(y), isValue: anchor === 'end', value: Number(value) }));
  // A label of a value stands 4 below its line.
  const axis = labels.filter(({ isValue }) => isValue).map(({ y, value }) => ({ y: y - 4, value }));
  const [zero, top] = [axis[0]!, axis.at(-1)!];
  const bars = [...html.matchAll(/<path d="M([^,]+),(\S+) V(\S+) q0,(\S+) ([^,]+),(\S+) h(\S+) q([^,]+),0 ([^,]+),(\S+) V(\S+) Z"/g)].map(([, ...numbers]) => {
    const [left, bottom, side, bend, inward, rise, flat, bendOut, outward, fall, end] = numbers.map(Number) as [number, number, number, number, number, number, number, number, number, number, number];
    return {
      left,
      right: left + inward + flat + outward,
      value: ((zero.y - (side + rise)) / (zero.y - top.y)) * top.value,
      isOnAxis: bottom === zero.y && end === zero.y,
      /** Whether both corners bend the same way, and end within the bar. */
      isEven: bend === rise && fall === -rise && inward === outward && bendOut === outward && inward === -rise && inward >= 0 && inward <= 4 && side <= bottom
    };
  });
  const [, width, height] = /viewBox="0 0 (\S+) ([^"]+)"/.exec(html)!;
  return { axis, weeks: labels.filter(({ isValue }) => !isValue).map(({ x, value }) => ({ x, value })), bars, width: Number(width), height: Number(height), lines: [...html.matchAll(/<line x1="([^"]+)" x2="([^"]+)" y1="([^"]+)"/g)].map(([, from, to, y]) => ({ from: Number(from), to: Number(to), y: Number(y) })) };
}
