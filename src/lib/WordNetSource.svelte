<script lang="ts">
  /** `of` names what comes from the word list. */
  let { of }: { of: string } = $props();
</script>

<!-- The credit that the licenses of the word list ask for. What was changed is in docs/VOCABULARY.md and docs/WORD-GROUPS.md. -->
<p class="muted">
  {of}: a selection from <a href="https://en-word.net/">Open English WordNet 2026</a>, © The Open English WordNet Team,
  <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>, derived from <a href="https://wordnet.princeton.edu/">Princeton WordNet</a>, © Princeton University.
  <a href="/licenses/open-english-wordnet.txt" data-sveltekit-reload>License notice</a>
</p>

<style>
  p { max-width: 42rem; font-size: .85rem; }
</style>
