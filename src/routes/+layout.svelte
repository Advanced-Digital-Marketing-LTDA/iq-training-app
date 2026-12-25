<script lang="ts">
  import { navigating } from '$app/state';
  import '../app.css';
  import type { LayoutProps } from './$types';

  let { data, children }: LayoutProps = $props();
</script>

{#if data.email}
  <header>
    <nav aria-label="Main">
      <a href="/">IQ Training App</a>
      <a href="/practice" data-sveltekit-preload-data="off">Practice</a>
      <a href="/lessons">Lessons</a>
      <a href="/words" data-sveltekit-preload-data="off">Vocabulary</a>
      <a href="/checks">Checks</a>
      <a href="/progress">Progress</a>
    </nav>
    <form method="POST" action="/sign-out">
      <span class="muted">{data.email}</span>
      <button>Sign out</button>
    </form>
  </header>
{/if}
<p class="loading muted" role="status">{navigating.to ? 'Loading…' : ''}</p>

{@render children()}

<style>
  header { display: flex; flex-wrap: wrap; gap: .75rem 1.5rem; align-items: center; justify-content: space-between; max-width: 64rem; margin: 0 auto; padding: .75rem 1.25rem; border-bottom: 1px solid var(--line); }
  nav, form { display: flex; flex-wrap: wrap; gap: .5rem 1.25rem; align-items: center; }
  .muted { overflow-wrap: anywhere; }
  .loading { position: fixed; bottom: .5rem; left: 1.25rem; margin: 0; pointer-events: none; }
  .loading:not(:empty) { padding: .25rem .6rem; border-radius: var(--radius); background: var(--surface); }
</style>
