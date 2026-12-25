<script lang="ts">
  import { LESSON_WORDS } from '#lib/lessons/words.js';
  import { sayDone } from '#lib/planner/words.js';
  import AnsweredOptions from '#lib/practice/AnsweredOptions.svelte';
  import QuestionPrompt from '#lib/practice/QuestionPrompt.svelte';
  import { sayRule, TASKS } from '#lib/practice/words.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const { question, isRight, choice, answer, missed, progress, lesson } = $derived(data);
  const isDone = $derived(lesson ? lesson.place === lesson.total : progress !== null && progress.done === progress.total);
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
      {#each missed as use}<li>{sayRule(question.type, use)} <a href="/lessons/{use.lesson}">Lesson: {LESSON_WORDS[use.lesson].title}</a></li>{/each}
    </ul>
  {/if}
  {#if lesson}
    <p>{LESSON_WORDS[lesson.name].title}: <strong>{isDone ? `lesson finished, ${lesson.right} of ${lesson.total} right` : `question ${lesson.place} of ${lesson.total}`}</strong></p>
  {:else if progress}
    <p>Mixed problems: <strong>{sayDone(progress)}</strong></p>
  {/if}
  <!-- Not loaded ahead of the click: loading it starts the clock of the next question. -->
  <p class="actions">
    {#if lesson && isDone}
      <a class="button" href="/lessons">See all lessons</a>
    {:else}
      <a class={['button', !isDone && 'primary']} href={lesson ? `/lessons/${lesson.name}/question` : '/practice'} data-sveltekit-preload-data="off">Next question</a>
    {/if}
    {#if progress}<a class={['button', isDone && 'primary']} href="/">Back to today’s session</a>{/if}
  </p>
  <h2>{TASKS[question.type]}</h2>
  <QuestionPrompt {question} />
  <AnsweredOptions {question} {answer} {choice} />
</main>

<style>
  .actions { display: flex; flex-wrap: wrap; gap: .75rem; }
</style>
