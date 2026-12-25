<script lang="ts">
  import type { Shown } from '#lib/server/questions/shown.js';
  import QuestionOption from './QuestionOption.svelte';
  import { isDrawn } from './words.js';

  /** The options of a question with the right one marked, and the user's own when there is one. */
  let { question, answer, choice }: { question: Shown; answer: number; choice?: number } = $props();
</script>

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
