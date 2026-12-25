<script lang="ts">
  import AnswerForm from '#lib/practice/AnswerForm.svelte';
  import QuestionPrompt from '#lib/practice/QuestionPrompt.svelte';
  import { TASKS } from '#lib/practice/words.js';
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
    <AnswerForm {question} button="Submit answer" sending="Checking…" alert={form ? alert : undefined} />
  {/key}
</main>

{#snippet alert()}
  {form?.message}
  {#if form && 'answered' in form}<a href="/practice/{form.answered}">See your answer</a>{/if}
{/snippet}
