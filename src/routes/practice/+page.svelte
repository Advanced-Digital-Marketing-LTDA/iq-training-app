<script lang="ts">
  import SendingForm from '#lib/SendingForm.svelte';
  import QuestionOption from '#lib/practice/QuestionOption.svelte';
  import QuestionPrompt from '#lib/practice/QuestionPrompt.svelte';
  import { isDrawn, TASKS } from '#lib/practice/words.js';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const question = $derived(data.question);
</script>

<svelte:head>
  <title>Practice</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  {#key question.id}
    <p class="muted">Level {question.level} of 10</p>
    <h1>{TASKS[question.type]}</h1>
    <QuestionPrompt {question} />
    <SendingForm>
      {#snippet children(isSending)}
        <input type="hidden" name="question" value={question.id} />
        <fieldset class={['options', isDrawn(question.type) && 'drawn']}>
          <legend>Your answer</legend>
          {#each question.options as _, index}
            <label class="option">
              <input type="radio" name="choice" value={index} required />
              <QuestionOption {question} {index} />
            </label>
          {/each}
        </fieldset>
        {#if form}
          <p class="error" role="alert">
            {form.message}
            {#if 'answered' in form}<a href="/practice/{form.answered}">See your answer</a>{/if}
          </p>
        {/if}
        <button class="primary" disabled={isSending}>{isSending ? 'Checking…' : 'Submit answer'}</button>
      {/snippet}
    </SendingForm>
  {/key}
</main>
