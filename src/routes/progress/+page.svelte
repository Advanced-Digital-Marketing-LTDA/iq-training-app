<script lang="ts">
  import Score from '#lib/checks/Score.svelte';
  import { AREA_LABELS, sayReview } from '#lib/planner/words.js';
  import HabitChart from '#lib/progress/HabitChart.svelte';
  import LogForm from '#lib/progress/LogForm.svelte';
  import { sayDay, sayDuration } from '#lib/progress/words.js';
  import type { WeekHabits } from '#lib/server/habits/weeks.js';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const { trend, habits, logs, areas, review, weeks } = $derived(data);

  const barsOf = (name: 'sleepMinutes' | 'exerciseMinutes', unit: number) => habits.map((own: WeekHabits) => ({ week: own.week, value: own[name] / unit, said: `Week ${own.week}: ${sayDuration(own[name])}` }));
</script>

<svelte:head>
  <title>Progress</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1>Progress</h1>

  <h2>Your score</h2>
  {#if trend}
    <Score {trend} below={habitCharts} />
  {:else}
    <p>Your first check sets your starting point, and the checks after it show how many points you gain. <a href="/checks">Go to your checks</a></p>
    {@render habitCharts()}
  {/if}

  <h2 id="log">Sleep and exercise</h2>
  <LogForm {logs} today={data.today} {form} />
  {#if logs.length === 0}
    <p>Nothing logged yet.</p>
  {:else}
    <div class="tables">
      {#if habits.length > 0}
        <table>
          <caption>Average of the logged days</caption>
          <thead><tr><th scope="col">Week</th><th scope="col">Sleep a night</th><th scope="col">Exercise a day</th><th scope="col">Days</th></tr></thead>
          <tbody>
            {#each habits as own}
              <tr><th scope="row">{own.week}</th><td>{sayDuration(own.sleepMinutes)}</td><td>{sayDuration(own.exerciseMinutes)}</td><td>{own.days}</td></tr>
            {/each}
          </tbody>
        </table>
      {:else}
        <p>Weekly averages begin with the day of your first check.</p>
      {/if}
      <table>
        <caption>Last logged days</caption>
        <thead><tr><th scope="col">Day</th><th scope="col">Sleep</th><th scope="col">Exercise</th></tr></thead>
        <tbody>
          {#each logs.slice(0, 7) as log (log.day)}
            <tr><th scope="row">{sayDay(log.day)}</th><td>{sayDuration(log.sleepMinutes)}</td><td>{sayDuration(log.exerciseMinutes)}</td></tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}

  <h2>Time for each area</h2>
  <table>
    <caption>Rule coaching and mixed problems</caption>
    <thead><tr><th scope="col">Area</th><th scope="col">Planned a day</th><th scope="col">Practiced so far</th></tr></thead>
    <tbody>
      {#each areas as { area, planned, practiced }}
        <tr><th scope="row">{AREA_LABELS[area]}</th><td>{planned} min</td><td>{sayDuration(practiced)}</td></tr>
      {/each}
    </tbody>
  </table>

  <h2>Latest change to your plan</h2>
  {#if review}
    <p><strong>Week {review.week}:</strong> {sayReview(review)}</p>
  {:else}
    <p>No change yet. The first look at your plan comes with the check of week 4.</p>
  {/if}

  <h2>Outside IQ tests</h2>
  <p>Took an IQ test with a psychologist? <a href="/outside-tests">Add the result</a></p>
</main>

{#snippet habitCharts()}
  {#if habits.length > 0}
    <HabitChart title="Hours of sleep a night" {weeks} bars={barsOf('sleepMinutes', 60)} />
    <HabitChart title="Minutes of exercise a day" {weeks} bars={barsOf('exerciseMinutes', 1)} />
  {/if}
{/snippet}

<style>
  h2 { margin-top: 2.5rem; }
  .tables { display: flex; flex-wrap: wrap; gap: 2rem 4rem; align-items: start; margin-top: 1.5rem; }
  table { border-collapse: collapse; font-variant-numeric: tabular-nums; }
  caption { text-align: left; font-weight: 600; margin-bottom: .4rem; }
  th, td { padding: .35rem 1.25rem .35rem 0; text-align: left; border-bottom: 1px solid var(--line); vertical-align: bottom; }
  tbody th { font-weight: 400; }
</style>
