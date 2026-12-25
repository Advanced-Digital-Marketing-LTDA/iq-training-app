<script lang="ts">
  import NBackRound from '#lib/experimental/NBackRound.svelte';
  import NotNow from '#lib/experimental/NotNow.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>Harder n-back</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  {#if data.round}
    <h1>Harder n-back: {data.round.back} back</h1>
    {#key data.round.seed}<NBackRound round={data.round} />{/key}
  {:else}
    <NotNow exercise="n-back" />
  {/if}
</main>
