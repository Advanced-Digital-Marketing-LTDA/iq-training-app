<script lang="ts">
  import type { SubmitFunction } from '$app/forms';
  import type { Snippet } from 'svelte';
  import { fromAction } from 'svelte/attachments';
  import { enhance } from '$app/forms';

  /** A form that posts to its own page without a reload, and tells its content while it is being sent. When the server can't be reached or fails, `onlost` is called with the error in place of the error page. */
  let { children, class: classes, onlost }: { children: Snippet<[isSending: boolean]>; class?: string; onlost?: (error: App.Error) => void } = $props();
  let isSending = $state(false);

  const submit: SubmitFunction<Record<string, unknown> | undefined, Record<string, unknown> | undefined> = () => {
    isSending = true;
    return async ({ result, update }) => {
      try {
        if (onlost && result.type === 'error' && (result.status === undefined || result.status >= 500)) onlost(result.error);
        else await update();
      } finally {
        isSending = false;
      }
    };
  };
</script>

<form method="POST" class={classes} {@attach fromAction(enhance, () => submit)}>
  {@render children(isSending)}
</form>
