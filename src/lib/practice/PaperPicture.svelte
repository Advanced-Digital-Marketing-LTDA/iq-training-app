<script lang="ts">
  import type { Cell } from '#lib/server/questions/question.js';
  import type { FoldStep, Point } from './paper.js';

  /** A sheet of `size` cells, whole or as it lies after a fold, with any holes. */
  let { size, step, holes = [] }: { size: number; step?: FoldStep; holes?: Cell[] } = $props();

  const outline = (shape: Point[]) => shape.map(({ x, y }) => `${x},${y}`).join(' ');
  const lines = $derived(Array.from({ length: size - 1 }, (_, i) => i + 1));
</script>

<svg viewBox="-0.2 -0.2 {size + 0.4} {size + 0.4}" aria-hidden="true">
  {#if step}
    <polygon points={outline(step.gone)} class="gone" />
    <polygon points={outline(step.paper)} class="paper" />
  {:else}
    <rect width={size} height={size} class="paper" />
  {/if}
  {#each lines as at}
    <path d="M{at},0 V{size} M0,{at} H{size}" class="grid" />
  {/each}
  {#if step}<polygon points={outline(step.flap)} class="flap" />{/if}
  {#each holes as { x, y }}
    <circle cx={x + 0.5} cy={y + 0.5} r="0.3" class="hole" />
  {/each}
</svg>

<style>
  svg { display: block; width: 100%; height: auto; }
  .paper { fill: var(--surface); stroke: currentColor; stroke-width: 0.08; }
  .grid { stroke: var(--muted); stroke-opacity: 0.6; stroke-width: 0.04; }
  .gone { fill: none; stroke: var(--muted); stroke-width: 0.06; stroke-dasharray: 0.2 0.15; }
  .flap { fill: var(--accent); fill-opacity: 0.35; stroke: currentColor; stroke-width: 0.06; }
  .hole { fill: currentColor; }
</style>
