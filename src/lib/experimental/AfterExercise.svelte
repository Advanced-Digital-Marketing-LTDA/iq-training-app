<script lang="ts">
  import { sayDone } from '#lib/planner/words.js';
  import type { Exercise } from '#lib/server/experimental/rotation.js';
  import type { Progress } from '#lib/server/planner/session.js';

  /** How far the slot is and the way on, below the result of an exercise. */
  let { exercise, next, progress }: { exercise: Exercise; next: string; progress: Progress | null } = $props();
  const isDone = $derived(progress !== null && progress.done === progress.total);
</script>

{#if progress}<p>Experimental slot: <strong>{sayDone(progress)}</strong></p>{/if}
<!-- Not loaded ahead of the click: loading it starts the clock. -->
<p class="actions">
  <a class={['button', !isDone && 'primary']} href="/exercise/{exercise}" data-sveltekit-preload-data="off">{next}</a>
  {#if progress}<a class={['button', isDone && 'primary']} href="/">Back to today’s session</a>{/if}
</p>
<p class="muted">This exercise is an experiment. Its results don’t count toward your score.</p>

<style>
  .actions { display: flex; flex-wrap: wrap; gap: .75rem; }
</style>
