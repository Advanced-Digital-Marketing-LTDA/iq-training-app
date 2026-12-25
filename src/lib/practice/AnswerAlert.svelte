<script lang="ts">
  /** Why an answer was not taken, with the way to the one given before, if there is one, under this path. */
  let { form, path }: { form: { message: string; answered?: number }; path: '/practice' | '/words' | '/exercise/relational' } = $props();
</script>

{form.message}
{#if form.answered !== undefined}<a href="{path}/{form.answered}">See your answer</a>{/if}
