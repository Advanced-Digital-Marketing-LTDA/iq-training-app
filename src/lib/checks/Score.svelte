<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Overview } from '#lib/server/checks/checks.js';
  import TrendChart from './TrendChart.svelte';
  import { sayRange, sayTrend, signed } from './words.js';

  /** The points gained, with the chart of every check and whatever goes `below` it. */
  let { trend, below }: { trend: NonNullable<Overview['trend']>; below?: Snippet } = $props();
</script>

{#if trend.gain}
  <p class="headline"><strong>{sayTrend(trend.gain)}</strong></p>
  <p>Trend since your first check: <strong>{signed(trend.gain.points)} points</strong>, with a range of {sayRange(trend.gain)}.</p>
  <p class="muted">Ten points means that you can solve questions one level harder. The trend is the straight line that fits all your answers best.</p>
{:else}
  <p>Your starting point is set. The next check shows the first trend.</p>
{/if}
<TrendChart {trend} {below} />

<style>
  .headline { font-size: 1.5rem; margin-bottom: .25rem; }
</style>
