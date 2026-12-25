<script lang="ts">
  import AfterExercise from '#lib/experimental/AfterExercise.svelte';
  import Premises from '#lib/experimental/Premises.svelte';
  import { sayAnswer, sayWhy } from '#lib/experimental/words.js';
  import MarkedChoices from '#lib/practice/MarkedChoices.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>{data.isRight ? 'Right' : 'Wrong'}: relational reasoning</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1 class={data.isRight ? 'success' : 'error'}>{data.isRight ? 'Right' : 'Wrong'}</h1>
  <p>{sayWhy(data)}</p>
  <AfterExercise exercise="relational" next="Next question" progress={data.progress} />
  <h2>The question</h2>
  <Premises premises={data.premises} />
  <MarkedChoices count={data.options.length} answer={data.answer} choice={data.choice}>
    {#snippet option(index)}<span>{sayAnswer(data.asked, data.options[index]!)}</span>{/snippet}
  </MarkedChoices>
</main>
