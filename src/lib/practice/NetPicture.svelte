<script lang="ts">
  import type { Contents } from '#lib/server/questions/question.js';
  import { STEADY, TURNING } from './symbols.js';

  /** The net as it lies on the table, with the symbols on the side that ends up outside. */
  let { faces, directed }: Contents['cube-net']['prompt'] = $props();
  const symbols = $derived(directed ? TURNING : STEADY);
  const width = $derived(Math.max(...faces.map(({ cell }) => cell.x)) + 1);
  const height = $derived(Math.max(...faces.map(({ cell }) => cell.y)) + 1);
</script>

<svg viewBox="-0.05 -0.05 {width + 0.1} {height + 0.1}" style:max-width="{width * 4}rem" aria-hidden="true">
  {#each faces as { cell, symbol, turn }}
    <rect x={cell.x} y={cell.y} width="1" height="1" />
    <path d={symbols[symbol]!.path} transform="translate({cell.x + 0.5} {cell.y + 0.5}) rotate({turn * 90}) scale(0.32)" />
  {/each}
</svg>

<style>
  svg { display: block; width: 100%; height: auto; margin: 1rem 0; }
  rect { fill: var(--surface); stroke: currentColor; stroke-width: 0.03; }
  path { fill: var(--accent); }
</style>
