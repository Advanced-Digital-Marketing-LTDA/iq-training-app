<script lang="ts">
  import type { Snippet } from 'svelte';

  /** Choices numbered from 0 with the right one marked, and the user's own when there is one. */
  let { count, isDrawn = false, option, answer, choice }: { count: number; isDrawn?: boolean; option: Snippet<[index: number]>; answer: number; choice?: number | undefined } = $props();
</script>

<ul class={['options', isDrawn && 'drawn']} aria-label="Answers">
  {#each { length: count } as _, index}
    <li class={['option', index === answer && 'right', index === choice && index !== answer && 'wrong']}>
      {@render option(index)}
      {#if index === answer || index === choice}
        <strong>{[index === answer && 'Right answer', index === choice && 'Your answer'].filter(Boolean).join(', ')}</strong>
      {/if}
    </li>
  {/each}
</ul>
