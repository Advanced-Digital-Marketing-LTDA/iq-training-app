<script lang="ts">
  import SendingForm from '#lib/SendingForm.svelte';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
</script>

<svelte:head>
  <title>Choose your password</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1>Choose your password</h1>
  <SendingForm class="fields">
    {#snippet children(isSending)}
      <label>Email address <input type="email" autocomplete="username" readonly value={data.email} /></label>
      <label>New password <input type="password" name="password" autocomplete="new-password" required aria-describedby="password-rule" /></label>
      <p id="password-rule" class="muted">At least 15 characters. A few words together work well.</p>
      <label>New password again <input type="password" name="repeated" autocomplete="new-password" required /></label>
      {#if form}<p class="error" role="alert">{form.message}</p>{/if}
      <button class="primary" disabled={isSending}>{isSending ? 'Saving…' : 'Save and sign in'}</button>
    {/snippet}
  </SendingForm>
</main>
