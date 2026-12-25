<script lang="ts">
  import { LESSON_WORDS } from '#lib/lessons/words.js';
  import PracticeForm from '#lib/practice/PracticeForm.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const { name, question, place, total } = $derived(data);
  const { title, steps } = $derived(LESSON_WORDS[name]);
</script>

<svelte:head>
  <title>{title}: question {place} of {total}</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  {#key question.id}
    <p class="muted"><a href="/lessons/{name}">{title}</a>: question {place} of {total}, level {question.level} of 10</p>
    {#if place === 1}
      <section class="card" aria-labelledby="steps">
        <p id="steps">Go step by step</p>
        <ol>
          {#each steps as step}<li>{step}</li>{/each}
        </ol>
      </section>
    {/if}
    <PracticeForm {question} {form} />
  {/key}
</main>

<style>
  .card { max-width: 42rem; }
  .card p { margin: 0; font-size: 1.1rem; font-weight: 700; }
  .card ol { margin: .5rem 0 0; padding-left: 1.25rem; }
  .card li { margin: .25rem 0; }
</style>
