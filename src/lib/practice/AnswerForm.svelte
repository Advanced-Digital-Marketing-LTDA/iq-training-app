<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Shown } from '#lib/server/questions/shown.js';
  import SendingForm from '#lib/SendingForm.svelte';
  import QuestionOption from './QuestionOption.svelte';
  import { isDrawn } from './words.js';

  /** The options of a question and the button that sends one. `alert` tells what went wrong with the answer before. */
  let { question, button, sending, alert }: { question: Shown; button: string; sending: string; alert?: Snippet | undefined } = $props();
</script>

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
    {#if alert}<p class="error" role="alert">{@render alert()}</p>{/if}
    <button class="primary" disabled={isSending}>{isSending ? sending : button}</button>
  {/snippet}
</SendingForm>
