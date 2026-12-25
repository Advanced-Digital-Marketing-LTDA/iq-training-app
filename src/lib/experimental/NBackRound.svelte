<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { invalidateAll } from '$app/navigation';
  import SendingForm from '#lib/SendingForm.svelte';
  import type { Stream } from '#lib/server/experimental/n-back.js';
  import type { ShownRound } from '#lib/server/experimental/rounds.js';
  import { isSkipped, type Moment, momentAt } from './run.js';
  import { saySquare } from './words.js';

  /** Runs one round on the screen and sends what was pressed when it is over. */
  let { round }: { round: ShownRound } = $props();

  const LETTERS = 'CHKLQRST';
  /** The cells of a grid of three by three that the places stand for. The middle one stays empty. */
  const CELLS = [0, 1, 2, 3, null, 4, 5, 6, 7];
  const BUTTONS = [
    { stream: 'place', key: 'a', label: 'Same place' },
    { stream: 'letter', key: 'l', label: 'Same letter' }
  ] as const satisfies { stream: Stream; key: string; label: string }[];
  /** Short enough that a square shows on time. */
  const TICK_MS = 25;

  let phase = $state<'ready' | 'running' | 'stopped' | 'over'>('ready');
  let moment = $state<Moment>({ trial: -1, isShown: false });
  let stoppedBy = $state('');
  /** Why the round is still here after it was sent. */
  let lost = $state<App.Error>();
  const pressed = { place: new SvelteSet<number>(), letter: new SvelteSet<number>() };
  let field = $state<HTMLInputElement>();
  let progress = $state<HTMLElement>();
  let timer: ReturnType<typeof setInterval> | undefined;

  const shown = $derived(phase === 'running' && moment.isShown ? round.trials[moment.trial]! : null);
  const canPress = $derived(phase === 'running' && moment.trial >= round.back);

  async function start() {
    phase = 'running';
    const startedAt = performance.now();
    let seen = -1;
    timer = setInterval(() => {
      const now = momentAt(performance.now() - startedAt, round.trials.length);
      if (isSkipped(seen, now, round.trials.length)) stop('your device paused it');
      else if (!now) void finish();
      else if (now.trial !== moment.trial || now.isShown !== moment.isShown) {
        moment = now;
        seen = now.trial;
      }
    }, TICK_MS);
    // The button that had the focus is gone.
    await tick();
    progress!.focus();
  }

  function stop(reason: string) {
    clearInterval(timer);
    stoppedBy = reason;
    phase = 'stopped';
  }

  async function finish() {
    clearInterval(timer);
    phase = 'over';
    await tick();
    field!.form!.requestSubmit();
  }

  function press(stream: Stream) {
    if (canPress) pressed[stream].add(moment.trial);
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    const button = BUTTONS.find(({ key }) => key === event.key.toLowerCase());
    if (button) press(button.stream);
  }

  /** Timers slow down in a hidden tab, and nobody sees the trials. */
  function onvisibilitychange() {
    if (document.hidden && phase === 'running') stop('the page was hidden');
  }

  onDestroy(() => clearInterval(timer));
</script>

<svelte:window {onkeydown} />
<svelte:document {onvisibilitychange} />

{#if phase === 'ready'}
  <p>A square with a letter shows up in the grid every two and a half seconds, {round.trials.length} times. Remember both.</p>
  <ul>
    <li>Is the square at the same place as <strong>{round.back} back</strong>? Press <kbd>A</kbd> or “Same place”.</li>
    <li>Is the letter the same as <strong>{round.back} back</strong>? Press <kbd>L</kbd> or “Same letter”.</li>
    <li>If both are the same, press both. If neither is, press nothing.</li>
  </ul>
  <p>The first {round.back === 1 ? 'one has' : `${round.back} have`} nothing to match. A round takes about a minute.</p>
  <noscript><p class="error">This exercise needs JavaScript, which is turned off in your browser.</p></noscript>
  <button class="primary" onclick={start}>Start the round</button>
{:else if phase === 'stopped'}
  <p class="error" role="alert">The round stopped because {stoppedBy}. It does not count.</p>
  <button class="primary" onclick={() => invalidateAll()}>Get a new round</button>
{:else}
  <p class="muted" tabindex="-1" bind:this={progress}>{phase === 'over' ? 'Round over' : moment.trial < 0 ? 'Get ready' : `${moment.trial + 1} of ${round.trials.length}`}</p>
  <p class="sr-only" role="status">{shown ? saySquare(CELLS.indexOf(shown.place), LETTERS[shown.letter]!) : ''}</p>
  <div class="grid" aria-hidden="true">
    {#each CELLS as place}
      <div class={['cell', shown && place === shown.place && 'on']}>{shown && place === shown.place ? LETTERS[shown.letter] : ''}</div>
    {/each}
  </div>
  <div class="buttons">
    {#each BUTTONS as { stream, key, label }}
      <button aria-pressed={pressed[stream].has(moment.trial)} disabled={!canPress} onclick={() => press(stream)}>{label} <kbd>{key.toUpperCase()}</kbd></button>
    {/each}
  </div>
{/if}

{#if phase === 'over'}
  <SendingForm onlost={error => (lost = error)}>
    {#snippet children(isSending)}
      {#if lost && !isSending}<p class="error" role="alert">The round could not be sent. Try again. Reference: <code>{lost.requestId}</code></p>{/if}
      <input type="hidden" name="round" value={round.id} bind:this={field} />
      <input type="hidden" name="seed" value={round.seed} />
      <input type="hidden" name="place" value={[...pressed.place].join(',')} />
      <input type="hidden" name="letter" value={[...pressed.letter].join(',')} />
      <button class="primary" disabled={isSending}>{isSending ? 'Sending…' : 'Send the round'}</button>
    {/snippet}
  </SendingForm>
{/if}

<style>
  ul { max-width: 42rem; }
  kbd { padding: .05rem .4rem; border: 1px solid var(--line); border-radius: 4px; font: inherit; font-size: .85em; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: .4rem; width: min(100%, 20rem); margin: 1rem 0; }
  .cell { display: grid; place-items: center; aspect-ratio: 1; border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); font-size: 2.5rem; font-weight: 700; }
  .on { background: var(--accent); color: var(--accent-text); border-color: var(--accent); }
  .buttons { display: grid; grid-template-columns: 1fr 1fr; gap: .4rem; width: min(100%, 20rem); margin-bottom: 1rem; touch-action: manipulation; }
  .buttons button { min-height: 3.5rem; }
  .buttons button:disabled { cursor: default; }
  .buttons [aria-pressed='true'] { border-color: var(--accent); box-shadow: inset 0 0 0 2px var(--accent); }
</style>
