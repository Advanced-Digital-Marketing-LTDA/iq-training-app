<script lang="ts">
  import type { Exercise } from '#lib/server/experimental/rotation.js';
  import { EXERCISE_NAMES } from './words.js';

  /** Shown in place of an exercise that today's session does not have. */
  let { exercise }: { exercise: Exercise } = $props();
</script>

<h1>{EXERCISE_NAMES[exercise]} is not up now</h1>
<p>The two experimental exercises take turns, two weeks each. The one whose turn it is opens with your session of the day.</p>
<p><a class="button primary" href="/">Go to today’s session</a></p>
