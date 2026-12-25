<script lang="ts">
  import type { Snippet } from 'svelte';
  import SendingForm from '#lib/SendingForm.svelte';

  /** Choices numbered from 0 and the button that sends one, for the question with this id. `alert` tells what went wrong with the answer before. */
  let { id, count, isDrawn = false, option, button, sending, alert }: { id: number; count: number; isDrawn?: boolean; option: Snippet<[index: number]>; button: string; sending: string; alert?: Snippet | undefined } = $props();
</script>

<SendingForm>
  {#snippet children(isSending)}
    <input type="hidden" name="question" value={id} />
    <fieldset class={['options', isDrawn && 'drawn']}>
      <legend>Your answer</legend>
      {#each { length: count } as _, index}
        <label class="option">
          <input type="radio" name="choice" value={index} required />
          {@render option(index)}
        </label>
      {/each}
    </fieldset>
    {#if alert}<p class="error" role="alert">{@render alert()}</p>{/if}
    <button class="primary" disabled={isSending}>{isSending ? sending : button}</button>
  {/snippet}
</SendingForm>
