<script lang="ts">
  import { habitChartOf } from './habit-chart.js';

  /** One bar for each week that has a value, and what to say about it. */
  let { title, weeks, bars }: { title: string; weeks: number; bars: { week: number; value: number; said: string }[] } = $props();
  const chart = $derived(habitChartOf(bars, weeks));
</script>

<figure>
  <figcaption>{title}</figcaption>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls on small screens, also with the keyboard) -->
  <div class="scroll" role="region" aria-label="Chart: {title}" tabindex="0">
    <svg viewBox="0 0 {chart.size.width} {chart.size.height}" aria-hidden="true">
      {#each chart.lines as { value, y }}
        <line x1={chart.plot.left} x2={chart.plot.right} y1={y} y2={y} class={['grid', value === 0 && 'zero']} />
        <text x={chart.plot.left - 8} y={y + 4} text-anchor="end">{value}</text>
      {/each}
      {#each chart.weeks as { week, x }}
        <text {x} y={chart.plot.bottom + 20} text-anchor="middle">{week}</text>
      {/each}
      {#each chart.bars as { left, width, path }, i}
        <g><title>{bars[i]!.said}</title><path d={path} /><rect x={left} y="0" {width} height={chart.plot.bottom} class="target" /></g>
      {/each}
    </svg>
  </div>
</figure>

<style>
  figure { margin: 1.25rem 0; max-width: 44rem; }
  figcaption { font-weight: 600; margin-bottom: .25rem; }
  .scroll { overflow-x: auto; }
  svg { display: block; width: 100%; min-width: 30rem; height: auto; }
  text { fill: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
  .grid { stroke: var(--line); }
  .zero { stroke: var(--muted); }
  path { fill: var(--accent); }
  .target { fill: transparent; }
</style>
