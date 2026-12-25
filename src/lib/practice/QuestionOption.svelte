<script lang="ts">
  import type { ShownQuestion } from '#lib/server/practice/practice.js';
  import FigurePicture from './FigurePicture.svelte';
  import PaperPicture from './PaperPicture.svelte';
  import { reachOf } from './reach.js';
  import ShapePicture from './ShapePicture.svelte';
  import { isDrawn, sayOption } from './words.js';

  let { question, index }: { question: ShownQuestion; index: number } = $props();
</script>

{#if question.type === 'grid-puzzle'}
  <FigurePicture figure={question.options[index]!} />
{:else if question.type === 'mental-rotation'}
  <ShapePicture {...question.options[index]!} reach={reachOf(question)} />
{:else if question.type === 'paper-folding'}
  <PaperPicture size={question.prompt.size} holes={question.options[index]!} />
{/if}
<span class={{ 'sr-only': isDrawn(question.type) }}>{sayOption(question, index)}</span>
