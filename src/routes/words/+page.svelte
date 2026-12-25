<script lang="ts">
  import AnswerAlert from '#lib/practice/AnswerAlert.svelte';
  import ChoiceForm from '#lib/practice/ChoiceForm.svelte';
  import { sayWait } from '#lib/vocabulary/say.js';
  import WordSource from '#lib/vocabulary/WordSource.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const { card } = $derived(data);
</script>

<svelte:head>
  <title>Vocabulary</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  {#if data.card}
    {#key data.card.id}
      <p class="muted">{data.card.asksFor === 'meaning' ? 'What does this word mean?' : 'Which word has this meaning?'}</p>
      <h1 class={data.card.asksFor === 'word' ? 'meaning' : undefined}>{data.card.prompt} <span class="muted">({data.card.part})</span></h1>
      <ChoiceForm id={data.card.id} count={data.card.options.length + 1} {option} button="Submit answer" sending="Checking…" alert={form ? alert : undefined} />
    {/key}
  {:else}
    <h1>No words to review now</h1>
    {#if form}<p class="error" role="alert">{@render alert()}</p>{/if}
    <p>The next one is due in {sayWait(data.waitMs)}.</p>
    <p><a class="button primary" href="/">Go to today’s session</a></p>
  {/if}
  <WordSource />
</main>

{#snippet option(index: number)}<span>{index === card?.options.length ? 'I don’t know' : card?.options[index]}</span>{/snippet}

{#snippet alert()}{#if form}<AnswerAlert {form} path="/words" />{/if}{/snippet}

<style>
  h1 .muted { font-size: 1rem; font-weight: 400; }
  .meaning { max-width: 42rem; font-size: 1.4rem; }
</style>
