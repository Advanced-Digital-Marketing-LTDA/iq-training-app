<script lang="ts">
  import { isRising, minutesFor, sayOpening } from '#lib/checks/words.js';
  import Score from '#lib/checks/Score.svelte';
  import SendingForm from '#lib/SendingForm.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const { open, next, isExtended, trend } = $derived(data);
</script>

<svelte:head>
  <title>Checks</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1>Checks</h1>
  {#if open}
    <p>You have answered {open.done} of {open.count} questions in this check. Finish it soon: it shows where you stood in the week you started it.</p>
    <!-- Not loaded ahead of the click: loading it starts the clock of the question. -->
    <p><a class="button primary" href="/checks/question" data-sveltekit-preload-data="off">Go on with the check</a></p>
  {:else if next?.opensInDays === 0}
    <p>This check has {next.count} questions and takes about {minutesFor(next.count)} minutes. You can stop and come back to it, but finish it within a few days: it shows where you stand this week. It never shows whether an answer was right.</p>
    <SendingForm>
      {#snippet children(isSending)}
        <button class="primary" disabled={isSending}>{isSending ? 'Starting…' : 'Start the check'}</button>
      {/snippet}
    </SendingForm>
  {:else if next}
    <p>{sayOpening(next.opensInDays)} It has {next.count} questions.</p>
  {:else}
    <p>{trend?.gain && isRising(trend.gain) ? 'Your gain is clear, so this was the last check of your program.' : 'That was the last check of your program.'}</p>
  {/if}
  {#if isExtended}
    <p>You are past week 12. Your program ends with the first long check in which your gain is clear, or with your first check from week 36 on.</p>
  {/if}

  <h2>Your score</h2>
  {#if !trend}
    <p>Your first check sets your starting point. The checks after it show how many points you gain.</p>
  {:else}
    <Score {trend} />
  {/if}
</main>
