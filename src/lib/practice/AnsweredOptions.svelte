<script lang="ts">
  import type { Shown } from '#lib/server/questions/shown.js';
  import MarkedChoices from './MarkedChoices.svelte';
  import QuestionOption from './QuestionOption.svelte';
  import { isDrawn } from './words.js';

  /** The options of a question with the right one marked, and the user's own when there is one. */
  let { question, answer, choice }: { question: Shown; answer: number; choice?: number } = $props();
</script>

<MarkedChoices count={question.options.length} isDrawn={isDrawn(question.type)} {answer} {choice}>
  {#snippet option(index)}<QuestionOption {question} {index} />{/snippet}
</MarkedChoices>
