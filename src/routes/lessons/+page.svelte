<script lang="ts">
  import { LESSON_WORDS, sayLesson } from '#lib/lessons/words.js';
  import { AREA_LABELS } from '#lib/planner/words.js';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
</script>

<svelte:head>
  <title>Lessons</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1>Lessons</h1>
  <p>Each lesson teaches one rule: how to spot it, a worked example and {data.total} questions. One lesson a day, 5 days a week, takes four weeks.</p>
  <p><a class="button primary" href="/lessons/{data.next}">Next: {LESSON_WORDS[data.next].title}</a></p>
  {#each data.areas as { area, lessons }}
    <h2>{AREA_LABELS[area]}</h2>
    <ul>
      {#each lessons as lesson}
        <li><a href="/lessons/{lesson.name}">{LESSON_WORDS[lesson.name].title}</a> <span class="muted">{sayLesson(lesson, data.total)}</span></li>
      {/each}
    </ul>
  {/each}
</main>

<style>
  ul { max-width: 42rem; padding: 0; list-style: none; }
  li { display: flex; flex-wrap: wrap; gap: .25rem 1rem; justify-content: space-between; padding: .55rem 0; border-bottom: 1px solid var(--line); }
</style>
