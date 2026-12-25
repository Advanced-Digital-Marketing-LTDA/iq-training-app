<script lang="ts">
  import type { ShownQuestion } from '#lib/server/practice/practice.js';
  import AnswerAlert from './AnswerAlert.svelte';
  import AnswerForm from './AnswerForm.svelte';
  import QuestionPrompt from './QuestionPrompt.svelte';
  import { TASKS } from './words.js';

  /** A practice question to answer. `form` is what came back from an answer that was not taken. */
  let { question, form }: { question: ShownQuestion; form: { message: string; answered?: number } | null } = $props();
</script>

<h1>{TASKS[question.type]}</h1>
<QuestionPrompt {question} />
<AnswerForm {question} button="Submit answer" sending="Checking…" alert={form ? alert : undefined} />

{#snippet alert()}{#if form}<AnswerAlert {form} path="/practice" />{/if}{/snippet}
