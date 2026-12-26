<script lang="ts">
  import { OUTSIDE_TEST_LABELS, OUTSIDE_TESTS, type OutsideTest } from '#lib/outside-tests/tests.js';
  import { sayFullDay } from '#lib/progress/words.js';
  import SendingForm from '#lib/SendingForm.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  const sayResult = (test: OutsideTest, takenOn: string) => `${OUTSIDE_TEST_LABELS[test]}, ${sayFullDay(takenOn)}`;
</script>

<svelte:head>
  <title>Outside IQ tests</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1>Outside IQ tests</h1>
  <p>Did you take an IQ test with a psychologist? Add the result here. The results of many users together show how points in this app compare with IQ scores.</p>
  <p>A result counts if the test is named in the list and you took it within four weeks of your first check. A second result of the same test counts if you took it within four weeks of a check from week 12 on.</p>

  <SendingForm action="?/save">
    {#snippet children(isSending)}
      <div class="fields">
        <label>Test
          <select name="test" required>
            <option value="">Pick a test</option>
            {#each OUTSIDE_TESTS as test}<option value={test}>{OUTSIDE_TEST_LABELS[test]}</option>{/each}
          </select>
        </label>
        <label>Day you took it <input type="date" name="day" min="1950-01-01" required /></label>
        <label>Full scale score <input type="number" name="score" min="40" max="200" step="1" inputmode="numeric" required /></label>
        <button class="primary" disabled={isSending}>{isSending ? 'Saving…' : 'Save result'}</button>
      </div>
    {/snippet}
  </SendingForm>
  {#if form && 'message' in form}<p class="error" role="alert">{form.message}</p>{/if}
  {#if form && 'done' in form}<p class="success" role="status">{form.done}</p>{/if}

  <h2>Your results</h2>
  {#if data.results.length === 0}
    <p>No results yet.</p>
  {:else}
    <p>Scores are not shown again. To correct one, save the same test and day with the right score.</p>
    <ul>
      {#each data.results as { test, takenOn } (`${test} ${takenOn}`)}
        <li>
          <span>{sayResult(test, takenOn)}</span>
          <SendingForm action="?/remove">
            {#snippet children(isSending)}
              <input type="hidden" name="test" value={test} />
              <input type="hidden" name="day" value={takenOn} />
              <button disabled={isSending} aria-label={`Remove ${sayResult(test, takenOn)}`}>{isSending ? 'Removing…' : 'Remove'}</button>
            {/snippet}
          </SendingForm>
        </li>
      {/each}
    </ul>
  {/if}
</main>

<style>
  h2 { margin-top: 2.5rem; }
  p { max-width: 42rem; }
  ul { display: grid; gap: .6rem; max-width: 42rem; padding: 0; list-style: none; }
  li { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; justify-content: space-between; padding-bottom: .6rem; border-bottom: 1px solid var(--line); }
</style>
