<script lang="ts">
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>IQ Training App</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1>IQ Training App</h1>
  {#if data.email}
    <p>Practice covers patterns, numbers, spatial reasoning and verbal logic. The questions get harder as you get better.</p>
    <p><a class="button primary" href="/practice" data-sveltekit-preload-data="off">Practice now</a></p>
    <p>A weekly check shows how many points you gain. Take the first one before you practice. <a href="/checks">Go to your checks</a></p>
  {:else}
    <p>Reasoning practice that gets harder as you get better. You need an invite to join.</p>
    <p><a class="button primary" href="/sign-in">Sign in</a></p>
  {/if}
</main>
