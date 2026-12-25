<script lang="ts">
  import NotNow from '#lib/experimental/NotNow.svelte';
  import Premises from '#lib/experimental/Premises.svelte';
  import { sayAnswer } from '#lib/experimental/words.js';
  import AnswerAlert from '#lib/practice/AnswerAlert.svelte';
  import ChoiceForm from '#lib/practice/ChoiceForm.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<svelte:head>
  <title>Relational reasoning</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  {#if data.question}
    {#key data.question.id}
      <h1>How does {data.question.asked[0]} relate to {data.question.asked[1]}?</h1>
      <Premises premises={data.question.premises} />
      <ChoiceForm id={data.question.id} count={data.question.options.length} button="Submit answer" sending="Checking…" alert={form ? alert : undefined}>
        {#snippet option(index)}<span>{sayAnswer(data.question!.asked, data.question!.options[index]!)}</span>{/snippet}
      </ChoiceForm>
    {/key}
  {:else}
    <NotNow exercise="relational" />
    {#if form}<p class="error" role="alert">{@render alert()}</p>{/if}
  {/if}
</main>

{#snippet alert()}{#if form}<AnswerAlert {form} path="/exercise/relational" />{/if}{/snippet}
