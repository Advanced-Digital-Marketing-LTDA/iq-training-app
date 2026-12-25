<script lang="ts">
  import AnswerForm from '#lib/practice/AnswerForm.svelte';
  import QuestionPrompt from '#lib/practice/QuestionPrompt.svelte';
  import { TASKS } from '#lib/practice/words.js';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const { question, place, count } = $derived(data);
</script>

<svelte:head>
  <title>Check: question {place} of {count}</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  {#key question.id}
    <p class="muted">Question {place} of {count}</p>
    <h1>{TASKS[question.type]}</h1>
    <QuestionPrompt {question} />
    <AnswerForm {question} button={place === count ? 'Finish the check' : 'Next question'} sending="Saving…" alert={form ? alert : undefined} />
    <p class="muted">Not sure? Pick your best guess.</p>
  {/key}
</main>

{#snippet alert()}
  {form?.message}
  <!-- A full load, because the address stays the same. -->
  {#if form && 'isAnswered' in form}<a href="/checks/question" data-sveltekit-reload>Go on with the check</a>{/if}
{/snippet}
