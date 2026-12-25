<script lang="ts">
  import type { Cell } from '#lib/server/questions/question.js';

  /** `reach` is half the width of the picture in squares, the same for all pictures of a question so that they can be compared. */
  let { cells, turn = 0, reach }: { cells: Cell[]; turn?: number; reach: number } = $props();

  const middle = (values: number[]) => (Math.min(...values) + Math.max(...values) + 1) / 2;
  const centre = $derived({ x: middle(cells.map(({ x }) => x)), y: middle(cells.map(({ y }) => y)) });
</script>

<svg viewBox="{-reach} {-reach} {2 * reach} {2 * reach}" aria-hidden="true">
  <g transform="rotate({turn * 45}) translate({-centre.x} {-centre.y})">
    {#each cells as { x, y }}
      <rect {x} {y} width="1" height="1" />
    {/each}
  </g>
</svg>

<style>
  svg { display: block; width: 100%; height: auto; }
  rect { fill: var(--accent); stroke: var(--surface); stroke-width: 0.08; }
</style>
