<script lang="ts">
  import SendingForm from '#lib/SendingForm.svelte';
  import type { PageProps } from './$types';

  let { form }: PageProps = $props();
</script>

<svelte:head>
  <title>Sign in</title>
  <meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main>
  <h1>Sign in</h1>
  <SendingForm class="fields">
    {#snippet children(isSending)}
      <label>Email address <input type="email" name="email" autocomplete="username" required value={form?.email ?? ''} /></label>
      <label>Password <input type="password" name="password" autocomplete="current-password" required /></label>
      {#if form}<p class="error" role="alert">{form.message}</p>{/if}
      <button class="primary" disabled={isSending}>{isSending ? 'Signing in…' : 'Sign in'}</button>
    {/snippet}
  </SendingForm>
  <p class="muted">Forgot your password? Ask the person who invited you for a new link.</p>
</main>
