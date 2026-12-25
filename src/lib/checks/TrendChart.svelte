<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Overview } from '#lib/server/checks/checks.js';
  import { chartOf, SIZE } from './chart.js';
  import { sayRange, signed } from './words.js';

  /** `below` stands right under the chart, so its weeks can line up with it. */
  let { trend, below }: { trend: NonNullable<Overview['trend']>; below?: Snippet | undefined } = $props();
  const chart = $derived(chartOf(trend));
</script>

<figure>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (it scrolls on small screens, also with the keyboard) -->
  <div class="scroll" role="region" aria-label="Chart of your checks" tabindex="0">
    <svg viewBox="0 0 {SIZE.width} {SIZE.height}" aria-hidden="true">
      {#each chart.lines as { points, y }}
        <line x1={chart.plot.left} x2={chart.plot.right} y1={y} y2={y} class={['grid', points === 0 && 'zero']} />
        <text x={chart.plot.left - 8} y={y + 4} text-anchor="end">{signed(points)}</text>
      {/each}
      {#each chart.weeks as { week, x }}
        <text {x} y={chart.plot.bottom + 20} text-anchor="middle">{week}</text>
      {/each}
      <text x={(chart.plot.left + chart.plot.right) / 2} y={SIZE.height - 2} text-anchor="middle">Week</text>
      {#if chart.trend}
        <line x1={chart.trend.from.x} y1={chart.trend.from.y} x2={chart.trend.to.x} y2={chart.trend.to.y} class="trend" />
      {/if}
      {#each chart.checks as check}
        <g class="check">
          <title>Week {check.week}: {signed(check.points)}, range {sayRange(check)}</title>
          <rect x={check.x - 12} y={check.to} width="24" height={check.from - check.to} class="target" />
          <line x1={check.x} x2={check.x} y1={check.from} y2={check.to} class="range" />
          <circle cx={check.x} cy={check.y} r="5" />
        </g>
      {/each}
    </svg>
  </div>
  <figcaption class="muted">Points above the start. Each dot is one check, with its range. {#if chart.trend}The line is the trend.{/if}</figcaption>
</figure>
{@render below?.()}

<table>
  <caption>Each check on its own</caption>
  <thead><tr><th scope="col">Week</th><th scope="col">Points</th><th scope="col">Range</th></tr></thead>
  <tbody>
    {#each trend.checks as check}
      <tr><th scope="row">{check.week}</th><td>{signed(check.points)}</td><td>{sayRange(check)}</td></tr>
    {/each}
  </tbody>
</table>

<style>
  figure { margin: 1.5rem 0; max-width: 44rem; }
  .scroll { overflow-x: auto; }
  svg { display: block; width: 100%; min-width: 30rem; height: auto; }
  text { fill: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
  .grid { stroke: var(--line); }
  .zero { stroke: var(--muted); }
  .trend { stroke: var(--accent); stroke-width: 2; }
  .range { stroke: var(--accent); }
  .target { fill: transparent; }
  circle { fill: var(--accent); stroke: var(--bg); stroke-width: 2; }
  table { border-collapse: collapse; font-variant-numeric: tabular-nums; }
  caption { text-align: left; font-weight: 600; margin-bottom: .4rem; }
  th, td { padding: .35rem 1.5rem .35rem 0; text-align: left; border-bottom: 1px solid var(--line); }
  tbody th { font-weight: 400; }
</style>
