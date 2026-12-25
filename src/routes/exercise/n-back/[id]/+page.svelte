<script lang="ts">
  import AfterExercise from '#lib/experimental/AfterExercise.svelte';
  import { sayStream } from '#lib/experimental/words.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const next = $derived(data.nextLevel > data.level ? 'The next round is harder.' : data.nextLevel < data.level ? 'The next round is easier.' : 'The next round is as hard as this one.');
</script>

<svelte:head>
  <title>Round finished: harder n-back</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1>Round finished: {data.back} back</h1>
  <ul>
    <li><strong>Place:</strong> {sayStream(data.streams.place)}</li>
    <li><strong>Letter:</strong> {sayStream(data.streams.letter)}</li>
  </ul>
  <p>{next}</p>
  <AfterExercise exercise="n-back" next="Next round" progress={data.progress} />
</main>
