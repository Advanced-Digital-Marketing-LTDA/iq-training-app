<script lang="ts">
  import { EXERCISE_NAMES } from '#lib/experimental/words.js';
  import { LESSON_WORDS } from '#lib/lessons/words.js';
  import { AREA_LABELS, PART_NAMES, sayDone, sayReview } from '#lib/planner/words.js';
  import SendingForm from '#lib/SendingForm.svelte';
  import type { AreaName } from '#lib/server/questions/areas.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  const { today, check } = $derived(data);
  const minutes = $derived(today ? today.parts.reduce((sum, part) => sum + part.minutes, 0) : 0);
</script>

<svelte:head>
  <title>{today ? 'Today' : 'IQ Training App'}</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  {#if !today}
    <h1>IQ Training App</h1>
    <p>Reasoning practice that gets harder as you get better. You need an invite to join.</p>
    <p><a class="button primary" href="/sign-in">Sign in</a></p>
  {:else if !today.isReady}
    <h1>Start with your first check</h1>
    <p>It sets your starting point, so take it before any training. After it, you train {minutes} minutes a day, 5 days a week, for 12 weeks. If your gain isn’t clear by then, you go on for up to 24 more.</p>
    <p><a class="button primary" href="/checks">{check === 'open' ? 'Go on with your first check' : 'Go to your first check'}</a></p>
  {:else}
    <h1>Today’s session</h1>
    {#if check}
      <p>{check === 'open' ? 'You are in the middle of a check.' : 'Your next check is open.'} It is best to take it before you train. <a href="/checks">Go to your checks</a></p>
    {/if}
    {#if today.isDone}
      <p class="success"><strong>Done for today.</strong></p>
      <p>Train 5 days a week. Come back tomorrow for the next session.</p>
    {:else if !today.hasSession}
      <p>{minutes} minutes in four parts. You can stop and come back to it today.</p>
      <SendingForm>
        {#snippet children(isSending)}
          <button class="primary" disabled={isSending}>{isSending ? 'Starting…' : 'Start today’s session'}</button>
        {/snippet}
      </SendingForm>
    {/if}
    <ol class="parts">
      {#each today.parts as part}
        <li class="card">
          <div>
            <h2>{PART_NAMES[part.name]}</h2>
            {#if part.name === 'coaching' && part.done < part.total}<p>{LESSON_WORDS[today.lesson].title}</p>{/if}
            {#if part.name === 'experimental' && today.exercise}<p>{EXERCISE_NAMES[today.exercise]}</p>{/if}
            <p class="muted">{today.hasSession ? sayDone(part) : `${part.minutes} minutes`}</p>
          </div>
          {#if today.hasSession && part.name === 'mixed'}
            <!-- Not loaded ahead of the click: loading it starts the clock of the question. -->
            <a class={['button', part.done < part.total && 'primary']} href="/practice" data-sveltekit-preload-data="off">{part.done < part.total ? 'Practice mixed problems' : 'Practice more mixed problems'}</a>
          {:else if today.hasSession && part.name === 'vocabulary'}
            <a class={['button', part.done < part.total && 'primary']} href="/words" data-sveltekit-preload-data="off">{part.done < part.total ? 'Review words' : 'Review more words'}</a>
          {:else if part.name === 'experimental' && today.exercise}
            <a class={['button', part.done < part.total && 'primary']} href="/exercise/{today.exercise}" data-sveltekit-preload-data="off">{part.done < part.total ? 'Go to the exercise' : 'Do more of the exercise'}</a>
          {:else if today.hasSession && part.name === 'coaching'}
            {#if part.done < part.total}
              <a class="button primary" href="/lessons/{today.lesson}">{part.done > 0 ? 'Go on with your lesson' : 'Start your lesson'}</a>
            {:else}
              <a class="button" href="/lessons">See all lessons</a>
            {/if}
          {/if}
        </li>
      {/each}
    </ol>

    <p><a class="button" href="/progress#log">Log sleep and exercise</a></p>

    <h2>Your plan</h2>
    <p>Rule coaching and mixed problems share their time among four areas. After the checks of weeks 4 and 8, time moves to the area where you gain clearly more.</p>
    <table>
      <caption class="sr-only">Minutes a day for each area</caption>
      <thead><tr><th scope="col">Area</th><th scope="col">Minutes a day</th></tr></thead>
      <tbody>
        {#each Object.entries(today.plan.minutes) as [area, share]}
          <tr><th scope="row">{AREA_LABELS[area as AreaName]}</th><td>{share}</td></tr>
        {/each}
      </tbody>
    </table>
    {#if today.plan.reviews.length > 0}
      <ul>
        {#each today.plan.reviews as review}<li><strong>Week {review.week}:</strong> {sayReview(review)}</li>{/each}
      </ul>
    {/if}
    {#if today.isFlat}
      <p>Your last six checks came out lower than the six before them. <a href="/checks">See your score</a></p>
    {/if}
  {/if}
</main>

<style>
  .parts { display: grid; gap: .75rem; max-width: 42rem; margin: 1.5rem 0 2.5rem; padding: 0; list-style: none; }
  .parts li { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; justify-content: space-between; padding: .9rem 1.1rem; }
  .parts h2 { margin: 0; font-size: 1.1rem; }
  .parts p { margin: .15rem 0 0; }
  table { border-collapse: collapse; font-variant-numeric: tabular-nums; }
  th, td { padding: .35rem 2rem .35rem 0; text-align: left; border-bottom: 1px solid var(--line); }
  tbody th { font-weight: 400; }
</style>
