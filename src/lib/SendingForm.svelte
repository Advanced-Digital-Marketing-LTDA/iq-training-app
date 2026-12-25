<script lang="ts">
  import type { SubmitFunction } from '$app/forms';
  import type { Snippet } from 'svelte';
  import { fromAction } from 'svelte/attachments';
  import { enhance } from '$app/forms';

  /** A form that posts to its own page without a reload, and tells its content while it is being sent. */
  let { children, class: classes }: { children: Snippet<[isSending: boolean]>; class?: string } = $props();
  let isSending = $state(false);

  const submit: SubmitFunction<Record<string, unknown> | undefined, Record<string, unknown> | undefined> = () => {
    isSending = true;
    return async ({ update }) => {
      try {
        await update();
      } finally {
        isSending = false;
      }
    };
  };
</script>

<form method="POST" class={classes} {@attach fromAction(enhance, () => submit)}>
  {@render children(isSending)}
</form>
