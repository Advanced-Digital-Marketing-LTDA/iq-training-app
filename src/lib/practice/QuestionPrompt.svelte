<script lang="ts">
  import type { ShownQuestion } from '#lib/server/practice/practice.js';
  import FigurePicture from './FigurePicture.svelte';
  import FoldingSteps from './FoldingSteps.svelte';
  import { reachOf } from './reach.js';
  import ShapePicture from './ShapePicture.svelte';
  import { SAY_OPTION, sayClue, sayFigure, sayStatement } from './words.js';

  let { question }: { question: ShownQuestion } = $props();
</script>

{#if question.type === 'grid-puzzle'}
  <ol class="grid" aria-label="Three rows of three figures; the last one is missing">
    {#each question.prompt.figures as figure}
      <li><FigurePicture {figure} /><span class="sr-only">{sayFigure(figure)}</span></li>
    {/each}
    <li class="empty">?</li>
  </ol>
{:else if question.type === 'number-series'}
  <p class="series">{question.prompt.terms.join(', ')}, {Array.from({ length: question.prompt.missing }, () => '?').join(', ')}</p>
{:else if question.type === 'number-grid'}
  <ol class="grid numbers" aria-label="Three rows of three numbers; the last one is missing">
    {#each question.prompt.cells as cell}<li>{cell}</li>{/each}
    <li class="empty">?</li>
  </ol>
{:else if question.type === 'mental-rotation'}
  <div class="shape"><ShapePicture cells={question.prompt.cells} reach={reachOf(question)} /></div>
  <p class="sr-only">{SAY_OPTION['mental-rotation']({ cells: question.prompt.cells, turn: 0 })}</p>
{:else if question.type === 'paper-folding'}
  <FoldingSteps {...question.prompt} />
{:else if question.type === 'syllogism'}
  <ul class="lines">
    {#each question.prompt.statements as statement}<li>{sayStatement(statement)}.</li>{/each}
  </ul>
{:else if question.type === 'ordering'}
  <p>{question.prompt.names.length} people stand in a line: {question.prompt.names.join(', ')}. Places are counted from 1 at the left.</p>
  <ul class="lines">
    {#each question.prompt.clues as clue}<li>{sayClue(clue)}</li>{/each}
  </ul>
  <p><strong>Who is at place {question.prompt.place}?</strong></p>
{/if}

<style>
  .grid { list-style: none; margin: 1rem 0; padding: 0; display: grid; grid-template-columns: repeat(3, 1fr); max-width: 22rem; border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; background: var(--line); gap: 1px; }
  .grid li { background: var(--surface); aspect-ratio: 1; padding: .35rem; }
  .numbers li, .grid .empty { display: grid; place-items: center; font-size: 1.5rem; font-variant-numeric: tabular-nums; }
  .grid .empty { color: var(--accent); font-weight: 700; }
  .series { font-size: 1.6rem; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .shape { max-width: 13rem; margin: 1rem 0; }
  .lines { font-size: 1.15rem; padding-left: 1.25rem; }
  .lines li { margin: .35rem 0; }
</style>
