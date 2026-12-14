<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import { lessonStatus } from '../lib/format';
  import type { Turn } from '../lib/types';

  /**
   * Where a turn stands, the same everywhere the teacher writes: while it runs, a pulsing chip saying what is being
   * written and a quiet button to stop it; once it stops unfinished, its state and a button to write it again.
   * `controls` hides the buttons where the turn cannot be acted on; `live: false` hides the running chip where a
   * heading already says it, as a question's does; `onpause` replaces pausing the turn, as an exercise's request is
   * withdrawn instead.
   */
  let {
    turn,
    label,
    pauseLabel,
    regenerateLabel,
    controls = true,
    live = true,
    onpause,
  }: {
    turn: Turn;
    label?: string;
    pauseLabel?: string;
    regenerateLabel?: string;
    controls?: boolean;
    live?: boolean;
    onpause?: () => Promise<unknown>;
  } = $props();

  const status = $derived(lessonStatus[turn.status]);

  // Stays busy until the refreshed turn shows the result, so a second click cannot repeat the request.
  let busy = $state(false);

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    await action();
    busy = false;
  }
</script>

{#if turn.status !== 'completed'}
  <span class="turn-controls">
    {#if turn.status === 'running'}
      {#if live}<span class="chip" role="status"><span class="live-dot" aria-hidden="true"></span>{label ?? t(status.label)}</span>{/if}
      {#if controls}
        <button class="btn btn-quiet btn-small" class:btn-flush={!live} disabled={busy} onclick={() => run(onpause ?? (() => app.pause(turn.id)))}>{pauseLabel ?? t('Pause')}</button>
      {/if}
    {:else}
      <span class="chip chip-{status.tone}">{t(status.label)}</span>
      {#if controls}
        <button class="btn btn-small" disabled={busy} onclick={() => run(() => app.regenerate(turn.id))}>{regenerateLabel ?? t('Regenerate')}</button>
      {/if}
    {/if}
  </span>
{/if}

<style>
  .turn-controls {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
</style>
