<script lang="ts">
  import type { Shown } from '#lib/server/questions/shown.js';
  import CubePicture from './CubePicture.svelte';
  import FigurePicture from './FigurePicture.svelte';
  import PaperPicture from './PaperPicture.svelte';
  import { reachOf } from './reach.js';
  import ShapePicture from './ShapePicture.svelte';
  import { isDrawn, sayOption } from './words.js';

  let { question, index }: { question: Shown; index: number } = $props();
</script>

{#if question.type === 'grid-puzzle' || question.type === 'figure-sequence' || question.type === 'odd-one-out'}
  <FigurePicture figure={question.options[index]!} />
{:else if question.type === 'mental-rotation'}
  <ShapePicture {...question.options[index]!} reach={reachOf(question)} />
{:else if question.type === 'paper-folding'}
  <PaperPicture size={question.prompt.size} holes={question.options[index]!} />
{:else if question.type === 'shape-assembly'}
  <ShapePicture cells={question.options[index]!} reach={reachOf(question)} />
{:else if question.type === 'cube-net'}
  <CubePicture view={question.options[index]!} directed={question.prompt.directed} />
{/if}
<span class={{ 'sr-only': isDrawn(question.type) }}>{sayOption(question, index)}</span>
