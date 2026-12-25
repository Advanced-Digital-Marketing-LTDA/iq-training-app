<script lang="ts">
  import { STEADY } from './symbols.js';

  let { symbol }: { symbol: number } = $props();
</script>

<svg viewBox="-1.1 -1.1 2.2 2.2" aria-hidden="true"><path d={STEADY[symbol]!.path} /></svg>

<style>
  svg { width: 1.5rem; height: 1.5rem; vertical-align: middle; }
  path { fill: var(--accent); }
</style>
