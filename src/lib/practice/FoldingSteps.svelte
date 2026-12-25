<script lang="ts">
  import type { Contents } from '#lib/server/questions/question.js';
  import { foldSteps } from './paper.js';
  import PaperPicture from './PaperPicture.svelte';
  import { SAY_OPTION, sayFold } from './words.js';

  let { size, folds, punches }: Contents['paper-folding']['prompt'] = $props();
  const steps = $derived(foldSteps(size, folds));
</script>

<ol>
  {#each steps as step, i}
    <li><PaperPicture {size} {step} /><span>{i + 1}. {sayFold(folds[i]!)}</span></li>
  {/each}
  <li>
    <PaperPicture {size} step={{ ...steps.at(-1)!, flap: [], gone: [] }} holes={punches} />
    <span>{steps.length + 1}. Punch {punches.length === 1 ? 'a hole' : `${punches.length} holes`}<span class="sr-only">. {SAY_OPTION['paper-folding'](punches)}</span></span>
  </li>
</ol>

<style>
  ol { list-style: none; margin: 1rem 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr)); gap: 1rem; max-width: 42rem; }
  li { display: grid; gap: .4rem; align-content: start; }
</style>
