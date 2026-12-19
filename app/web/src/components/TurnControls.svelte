<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { course as app, type Turn } from '../lib/course.svelte';
  import { learning } from '../lib/learning.svelte';
  import { lessonStatus } from '../lib/format';
  import { host } from '../lib/host.svelte';

  /**
   * Where a turn stands, the same everywhere the teacher writes: while it runs, a pulsing chip saying what is being
   * written and a quiet Stop (the text so far is kept, but nothing continues from it); once it stops unfinished, its state and a button to write it again.
   * `controls` hides the buttons where the turn cannot be acted on; `chip: false` hides the state where a heading
   * already shows it, as a question's does; `onstop` replaces pausing the turn, as an
   * exercise's request is withdrawn instead.
   */
  let {
    turn,
    label,
    stopLabel,
    regenerateLabel,
    controls = true,
    chip = true,
    onstop,
  }: {
    turn: Turn;
    label?: string;
    stopLabel?: string;
    regenerateLabel?: string;
    controls?: boolean;
    chip?: boolean;
    onstop?: () => Promise<unknown>;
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
      <span class="chip" role="status"><span class="live-dot" aria-hidden="true"></span>{label ?? t(status.label)}</span>
      {#if controls && host.offer.learn}
        <button class="btn btn-quiet btn-small" aria-busy={busy} disabled={busy} onclick={() => run(onstop ?? (() => app.pause(turn.id)))}>{stopLabel ?? t('Stop')}</button>
      {/if}
    {:else}
      {#if chip}<span class="chip chip-{status.tone}">{t(status.label)}</span>{/if}
      {#if controls && host.offer.learn}
        <button class="btn btn-small" aria-busy={busy} disabled={busy} onclick={() => run(() => learning.regenerate(turn.id))}>{regenerateLabel ?? t('Regenerate')}</button>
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
