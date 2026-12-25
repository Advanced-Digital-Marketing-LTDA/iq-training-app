<script lang="ts">
  import { sayDone } from '#lib/planner/words.js';
  import MarkedChoices from '#lib/practice/MarkedChoices.svelte';
  import { sayGap } from '#lib/vocabulary/say.js';
  import WordSource from '#lib/vocabulary/WordSource.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const { entry, options, answer, choice, isRight, gapDays, progress } = $derived(data);
  const isDone = $derived(progress !== null && progress.done === progress.total);
</script>

<svelte:head>
  <title>{isRight ? 'Right' : 'Wrong'}: vocabulary</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1 class={isRight ? 'success' : 'error'}>{isRight ? 'Right' : options[choice] ? 'Wrong' : 'A word to learn'}</h1>
  <dl>
    <dt><strong>{entry.word}</strong> <span class="muted">({entry.part})</span></dt>
    <dd>{entry.meaning}</dd>
    {#if entry.example}<dd class="muted">“{entry.example}”</dd>{/if}
  </dl>
  <p>This word is due again {sayGap(gapDays)} after your answer.</p>
  {#if progress}<p>Vocabulary: <strong>{sayDone(progress)}</strong></p>{/if}
  <!-- Not loaded ahead of the click: loading it starts the clock of the next word. -->
  <p class="actions">
    <a class={['button', !isDone && 'primary']} href="/words" data-sveltekit-preload-data="off">Next word</a>
    {#if progress}<a class={['button', isDone && 'primary']} href="/">Back to today’s session</a>{/if}
  </p>
  <h2>All four words</h2>
  <MarkedChoices count={options.length} {option} {answer} {choice} />
  <WordSource />
</main>

{#snippet option(index: number)}<span><strong>{options[index]!.word}</strong>: {options[index]!.meaning}</span>{/snippet}

<style>
  dl { max-width: 42rem; margin: 1rem 0; }
  dt { font-size: 1.4rem; }
  dd { margin: .25rem 0 0; }
  .actions { display: flex; flex-wrap: wrap; gap: .75rem; }
</style>
