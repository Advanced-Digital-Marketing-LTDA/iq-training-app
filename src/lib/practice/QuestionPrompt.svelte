<script lang="ts">
  import type { Shown } from '#lib/server/questions/shown.js';
  import { sayCardRule, sayFace, sayScale, sayWeights } from './check-words.js';
  import FigurePicture from './FigurePicture.svelte';
  import FoldingSteps from './FoldingSteps.svelte';
  import NetPicture from './NetPicture.svelte';
  import { reachOf } from './reach.js';
  import ShapePicture from './ShapePicture.svelte';
  import SymbolPicture from './SymbolPicture.svelte';
  import WordGroupSource from './WordGroupSource.svelte';
  import { sayAttendanceClue, sayClue, sayFigure, sayPointsClue, sayShape, sayStatement } from './words.js';

  let { question }: { question: Shown } = $props();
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
  <p class="sr-only">{sayShape(question.prompt.cells)}</p>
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
{:else if question.type === 'comparison'}
  <p>{question.prompt.names.length} people played a game: {question.prompt.names.join(', ')}. No two have the same number of points.</p>
  <ul class="lines">
    {#each question.prompt.clues as clue}<li>{sayPointsClue(clue)}</li>{/each}
  </ul>
  <p><strong>Who has the {question.prompt.place.replace('-', ' ')} points?</strong></p>
{:else if question.type === 'deduction'}
  <ul class="lines">
    {#each question.prompt.clues as clue}<li>{sayAttendanceClue(clue)}</li>{/each}
  </ul>
{:else if question.type === 'odd-word-out'}
  <WordGroupSource />
{:else if question.type === 'figure-sequence'}
  <ol class="sequence" aria-label="Six figures in a line; the seventh is missing">
    {#each question.prompt.figures as figure}
      <li><FigurePicture {figure} /><span class="sr-only">{sayFigure(figure)}</span></li>
    {/each}
    <li class="empty">?</li>
  </ol>
{:else if question.type === 'missing-operator'}
  <p class="series">{question.prompt.numbers.join(' ? ')} = {question.prompt.result}</p>
  <p>One sign goes in each empty place, in the order given. Work out × and ÷ before + and −.</p>
{:else if question.type === 'balance-puzzle'}
  <p>The two sides of each scale weigh the same.</p>
  <ul class="scales">
    {#each question.prompt.scales as scale}
      <li>{@render weights(scale.left)}<span aria-hidden="true">=</span>{@render weights(scale.right)}<span class="sr-only">{sayScale(scale)}</span></li>
    {/each}
  </ul>
  <p>
    <strong>How many</strong> {@render weights([question.prompt.unit])}<span class="sr-only">{sayWeights([question.prompt.unit])}</span>
    <strong>weigh the same as</strong> {@render weights(question.prompt.weigh)}<span class="sr-only">{sayWeights(question.prompt.weigh)}</span><strong>?</strong>
  </p>
{:else if question.type === 'shape-assembly'}
  <p>The pieces can be turned, but not flipped.</p>
  <ul class="pieces" aria-label="Pieces">
    {#each question.prompt.pieces as piece}
      <li><ShapePicture cells={piece} reach={reachOf(question)} /><span class="sr-only">{sayShape(piece)}</span></li>
    {/each}
  </ul>
{:else if question.type === 'cube-net'}
  <p>The symbols end up on the outside of the cube.</p>
  <NetPicture {...question.prompt} />
  <ul class="sr-only" aria-label="Faces of the net">
    {#each question.prompt.faces as face}<li>Row {face.cell.y + 1} column {face.cell.x + 1}: {sayFace(face, question.prompt.directed)}</li>{/each}
  </ul>
{:else if question.type === 'rule-testing'}
  <p>Each card has a letter on one side and a number on the other. The rule is:</p>
  <p class="rule"><strong>{sayCardRule(question.prompt.rule)}</strong></p>
  <ul class="cards" aria-label="Cards">
    {#each question.prompt.cards as card}<li>{card}</li>{/each}
  </ul>
{:else if question.type === 'analogy'}
  <p class="series">{question.prompt.pair[0]} is to {question.prompt.pair[1]} as {question.prompt.word} is to ?</p>
{/if}

{#snippet weights(symbols: readonly number[])}
  <span class="weights" aria-hidden="true">{#each symbols as symbol}<SymbolPicture {symbol} />{/each}</span>
{/snippet}

<style>
  .grid { list-style: none; margin: 1rem 0; padding: 0; display: grid; grid-template-columns: repeat(3, 1fr); max-width: 22rem; border: 1px solid var(--line); border-radius: var(--radius); overflow: hidden; background: var(--line); gap: 1px; }
  .grid li { background: var(--surface); aspect-ratio: 1; padding: .35rem; }
  .numbers li, .grid .empty { display: grid; place-items: center; font-size: 1.5rem; font-variant-numeric: tabular-nums; }
  .grid .empty { color: var(--accent); font-weight: 700; }
  .series { font-size: 1.6rem; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .shape { max-width: 13rem; margin: 1rem 0; }
  .sequence { list-style: none; margin: 1rem 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(5rem, 1fr)); gap: .5rem; max-width: 42rem; }
  .sequence li { border: 1px solid var(--line); border-radius: var(--radius); background: var(--surface); aspect-ratio: 1; padding: .25rem; }
  .sequence .empty { display: grid; place-items: center; font-size: 1.5rem; font-weight: 700; color: var(--accent); }
  .scales, .pieces, .cards { list-style: none; margin: 1rem 0; padding: 0; }
  .scales { display: grid; gap: .6rem; }
  .scales li { display: flex; flex-wrap: wrap; gap: .25rem .75rem; align-items: center; }
  .weights { display: inline-flex; flex-wrap: wrap; gap: .2rem; vertical-align: middle; }
  .pieces { display: grid; grid-template-columns: repeat(auto-fill, minmax(7rem, 1fr)); gap: .5rem; max-width: 32rem; }
  .rule { font-size: 1.2rem; }
  .cards { display: flex; flex-wrap: wrap; gap: .6rem; }
  .cards li { display: grid; place-items: center; min-width: 3.5rem; height: 4.75rem; font-size: 1.6rem; font-weight: 600; background: var(--surface); border: 2px solid var(--line); border-radius: var(--radius); }
  .lines { font-size: 1.15rem; padding-left: 1.25rem; }
  .lines li { margin: .35rem 0; }
</style>
