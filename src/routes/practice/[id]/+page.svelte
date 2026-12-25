<script lang="ts">
  import QuestionOption from '#lib/practice/QuestionOption.svelte';
  import QuestionPrompt from '#lib/practice/QuestionPrompt.svelte';
  import { isDrawn, sayRule, TASKS } from '#lib/practice/words.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const { question, isRight, choice, answer, missed } = $derived(data);
</script>

<svelte:head>
  <title>{isRight ? 'Right' : 'Wrong'}: practice</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <p class="muted">Level {question.level} of 10</p>
  <h1 class={isRight ? 'success' : 'error'}>{isRight ? 'Right' : 'Wrong'}</h1>
  {#if !isRight}
    <h2>{missed.length === 1 ? 'The rule you missed' : 'The rules in this question'}</h2>
    <ul>
      {#each missed as use}<li>{sayRule(question.type, use)}</li>{/each}
    </ul>
  {/if}
  <!-- Not loaded ahead of the click: loading it starts the clock of the next question. -->
  <p><a class="button primary" href="/practice" data-sveltekit-preload-data="off">Next question</a></p>
  <h2>{TASKS[question.type]}</h2>
  <QuestionPrompt {question} />
  <ul class={['options', isDrawn(question.type) && 'drawn']} aria-label="Answers">
    {#each question.options as _, index}
      <li class={['option', index === answer && 'right', index === choice && index !== answer && 'wrong']}>
        <QuestionOption {question} {index} />
        {#if index === answer || index === choice}
          <strong>{[index === answer && 'Right answer', index === choice && 'Your answer'].filter(Boolean).join(', ')}</strong>
        {/if}
      </li>
    {/each}
  </ul>
</main>
