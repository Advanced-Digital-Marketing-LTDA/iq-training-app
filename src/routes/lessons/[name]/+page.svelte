<script lang="ts">
  import { LESSON_WORDS } from '#lib/lessons/words.js';
  import AnsweredOptions from '#lib/practice/AnsweredOptions.svelte';
  import QuestionPrompt from '#lib/practice/QuestionPrompt.svelte';
  import { TASKS } from '#lib/practice/words.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const { name, example, answer, inRound, total } = $derived(data);
  const { title, steps, worked } = $derived(LESSON_WORDS[name]);
</script>

<svelte:head>
  <title>{title}: lesson</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <p class="muted"><a href="/lessons">All lessons</a></p>
  <h1>{title}</h1>
  <h2>How to solve it</h2>
  <ol class="text">
    {#each steps as step}<li>{step}</li>{/each}
  </ol>

  <h2>Worked example</h2>
  <h3>{TASKS[example.type]}</h3>
  <QuestionPrompt question={example} />
  <ol class="text">
    {#each worked as step}<li>{step}</li>{/each}
  </ol>
  <AnsweredOptions question={example} {answer} />

  <h2>Your turn</h2>
  <p>{total} questions. The first is an easy one, with the steps next to it.</p>
  <!-- Not loaded ahead of the click: loading it starts the clock of the question. -->
  <p><a class="button primary" href="/lessons/{name}/question" data-sveltekit-preload-data="off">{inRound > 0 ? `Go on with question ${inRound + 1} of ${total}` : 'Start the questions'}</a></p>
</main>

<style>
  .text { max-width: 42rem; }
  .text li { margin: .4rem 0; }
</style>
