<script lang="ts">
  import type { Figure } from '#lib/server/questions/figure.js';

  let { figure }: { figure: Figure } = $props();

  /** The five shapes, drawn within 1 of the middle. Each looks different at every one of the eight angles. */
  const SHAPES = [
    'M0,-1 L0.8,0 L0.3,0 L0.3,1 L-0.3,1 L-0.3,0 L-0.8,0 Z',
    'M-0.65,-1 L0,-1 L0,0.35 L0.75,0.35 L0.75,1 L-0.65,1 Z',
    'M0,-1 L0.55,0.9 L-0.55,0.9 Z',
    'M-0.95,0.4 A0.95,0.95 0 0 1 0.95,0.4 Z',
    'M0,0 L0.6,-0.7 A0.92,0.92 0 1 1 -0.6,-0.7 Z'
  ];
  /** How many copies stand in each row. */
  const ROWS = [[1], [2], [2, 1], [2, 2], [3, 2], [3, 3], [3, 3, 1], [3, 3, 2], [3, 3, 3]];
  const MARK_PLACES = [0, 1, 2, 3, 4, 5];

  const rows = $derived(ROWS[figure.count - 1]!);
  const room = $derived(60 / Math.max(rows.length, rows[0]!));
  const copies = $derived(rows.flatMap((inRow, row) => Array.from({ length: inRow }, (_, i) => ({ x: (i - (inRow - 1) / 2) * room, y: (row - (rows.length - 1) / 2) * room }))));
</script>

<svg viewBox="-50 -50 100 100" aria-hidden="true">
  {#each copies as { x, y }}
    <path d={SHAPES[figure.shape]} transform="translate({x} {y}) rotate({figure.angle * 45}) scale({room * 0.38})" class="shape" style:fill-opacity={figure.shade / 4} />
  {/each}
  {#each MARK_PLACES as place}
    {#if (figure.marks >> place) & 1}
      <circle cx="0" cy="-44" r="4.5" transform="rotate({place * 60})" class="mark" />
    {/if}
  {/each}
</svg>

<style>
  svg { display: block; width: 100%; height: auto; }
  .shape { fill: currentColor; stroke: currentColor; stroke-width: 1.5; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
  .mark { fill: var(--accent); }
</style>
