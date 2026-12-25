<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Shown } from '#lib/server/questions/shown.js';
  import ChoiceForm from './ChoiceForm.svelte';
  import QuestionOption from './QuestionOption.svelte';
  import { isDrawn } from './words.js';

  /** The options of a question and the button that sends one. `alert` tells what went wrong with the answer before. */
  let { question, button, sending, alert }: { question: Shown; button: string; sending: string; alert?: Snippet | undefined } = $props();
</script>

<ChoiceForm id={question.id} count={question.options.length} isDrawn={isDrawn(question.type)} {button} {sending} {alert}>
  {#snippet option(index)}<QuestionOption {question} {index} />{/snippet}
</ChoiceForm>
