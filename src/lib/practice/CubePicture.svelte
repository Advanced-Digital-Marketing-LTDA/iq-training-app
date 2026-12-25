<script lang="ts">
  import type { CubeView } from '#lib/server/questions/question.js';
  import { STEADY, TURNING } from './symbols.js';

  let { view, directed }: { view: CubeView; directed: boolean } = $props();
  const symbols = $derived(directed ? TURNING : STEADY);

  /** Where each face lies, seen from above the corner that all three share. A face runs from 0 to 1 to its right and downwards. */
  const PLACES = { top: '0.866 0.5 -0.866 0.5 0 -1', front: '0.866 0.5 0 1 -0.866 -0.5', right: '0.866 -0.5 0 1 0 0' } as const;
  const SIDES = ['top', 'front', 'right'] as const;
</script>

<svg viewBox="-0.95 -1.05 1.9 2.1" aria-hidden="true">
  {#each SIDES as side}
    <g transform="matrix({PLACES[side]})">
      <rect width="1" height="1" class={side} />
      <path d={symbols[view[side].symbol]!.path} transform="translate(0.5 0.5) rotate({view[side].turn * 90}) scale(0.32)" />
    </g>
  {/each}
</svg>

<style>
  svg { display: block; width: 100%; height: auto; }
  rect { fill: var(--surface); stroke: currentColor; stroke-width: 0.03; stroke-linejoin: round; }
  path { fill: var(--accent); }
</style>
