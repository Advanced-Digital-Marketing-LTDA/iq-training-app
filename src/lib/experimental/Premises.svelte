<script lang="ts">
  import type { Premise } from '#lib/server/experimental/relational.js';
  import { sayPremise } from './words.js';

  let { premises }: { premises: Premise[] } = $props();
  const hasOpposites = $derived(premises.some(({ relation }) => relation === 'same' || relation === 'opposite'));
</script>

<p class="muted">The words are made up.{#if hasOpposites}{' '}Two words that are both the opposite of a third are the same.{/if}</p>
<ul>
  {#each premises as premise}<li>{sayPremise(premise)}.</li>{/each}
</ul>

<style>
  ul { padding-left: 1.2rem; font-size: 1.2rem; }
</style>
