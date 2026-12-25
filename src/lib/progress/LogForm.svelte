<script lang="ts">
  import { onMount } from 'svelte';
  import SendingForm from '#lib/SendingForm.svelte';
  import type { DailyLog } from '#lib/server/habits/weeks.js';
  import { localDay } from './words.js';

  /** Takes the sleep and exercise of a day. `today` is the day on the server, which stands in until the browser tells its own. */
  let { logs, today, form }: { logs: DailyLog[]; today: string; form: { message: string } | { saved: string } | null } = $props();

  // svelte-ignore state_referenced_locally (only where the form begins)
  let day = $state(today);
  let sleep = $state<number | null>(null);
  let exercise = $state<number | null>(null);
  /** Null until the browser tells it. */
  let offset = $state<number | null>(null);
  /** Whether the numbers were typed and not sent yet. They stay when the day is corrected. */
  let isTyped = $state(false);
  /** Whether the answer to the last sending still fits the fields. */
  let isShown = $state(true);

  /** Puts in what is logged for the day already. */
  function fill() {
    isShown = false;
    if (isTyped) return;
    const log = logs.find(own => own.day === day);
    sleep = log ? log.sleepMinutes / 60 : null;
    exercise = log ? log.exerciseMinutes : null;
  }

  function typed() {
    isTyped = true;
    isShown = false;
  }

  fill();
  isShown = true;
  // svelte-ignore state_referenced_locally (what the fields began with)
  const filled = { sleep, exercise };

  $effect(() => {
    // What came back from sending is about the fields as they were sent.
    if (!form) return;
    isShown = true;
    if ('saved' in form) isTyped = false;
  });

  onMount(() => {
    const now = new Date();
    offset = -now.getTimezoneOffset();
    // The fields can be filled in before the page is ready.
    if (day === today) day = localDay(now);
    isTyped = sleep !== filled.sleep || exercise !== filled.exercise;
    fill();
    isShown = true;
  });
</script>

<noscript><p class="error">The log needs JavaScript, which is turned off in your browser.</p></noscript>
<SendingForm keeps>
  {#snippet children(isSending)}
    <input type="hidden" name="offset" value={offset} />
    <div class="log">
      <label>Day <input type="date" name="day" required bind:value={day} onchange={fill} /></label>
      <label>Sleep that night, in hours <input type="number" name="sleep" min="0" max="24" step="0.25" inputmode="decimal" required bind:value={sleep} oninput={typed} /></label>
      <label>Exercise that day, in minutes <input type="number" name="exercise" min="0" max="1440" step="1" inputmode="numeric" required bind:value={exercise} oninput={typed} /></label>
      <button class="primary" disabled={isSending || offset === null}>{offset === null ? 'Getting ready…' : isSending ? 'Saving…' : 'Save sleep and exercise'}</button>
    </div>
    {#if isShown && form && 'message' in form}<p class="error" role="alert">{form.message}</p>{/if}
    {#if isShown && form && 'saved' in form && !isSending}<p class="success" role="status">Saved.</p>{/if}
  {/snippet}
</SendingForm>

<style>
  .log { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: 1rem; align-items: end; max-width: 60rem; }
</style>
