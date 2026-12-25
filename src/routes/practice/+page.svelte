<script lang="ts">
  import PracticeForm from '#lib/practice/PracticeForm.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const question = $derived(data.question);
</script>

<svelte:head>
  <title>Practice</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  {#key question.id}
    <p class="muted">Level {question.level} of 10</p>
    <PracticeForm {question} {form} />
  {/key}
</main>
