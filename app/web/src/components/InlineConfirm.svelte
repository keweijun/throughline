<script lang="ts">
  import { t } from '../lib/i18n.svelte';

  /**
   * A confirmation shown next to what asked for it, never as a popup: what will happen, the action and a way back.
   * The action takes the focus, so a learner who pressed Delete with the keyboard confirms with Enter; Escape cancels.
   * With `choices`, the learner picks one of several actions (why they skip an exercise, say); the first takes focus.
   */
  let {
    message,
    label,
    confirmLabel = '',
    choices = [],
    cancelLabel,
    onconfirm,
    oncancel,
    danger = false,
    busy = false,
    compact = false,
  }: {
    message: string;
    /** The group's name for screen readers, when the message is too long to serve as one. */
    label?: string;
    confirmLabel?: string;
    /** Several actions instead of one, each with its own label. */
    choices?: { label: string; run: () => void }[];
    cancelLabel?: string;
    onconfirm?: () => void;
    oncancel: () => void;
    /** The action removes or hides something: its button is drawn in the danger colour. */
    danger?: boolean;
    busy?: boolean;
    /** On one line, for a small row such as a note's or a course card's actions. */
    compact?: boolean;
  } = $props();

  let action = $state<HTMLButtonElement>();
  $effect(() => {
    action?.focus({ preventScroll: true });
  });

  function keydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    oncancel();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="inline-confirm confirmation" class:compact role="group" aria-label={label ?? message} onkeydown={keydown}>
  <p>{message}</p>
  <div class="buttons">
    {#if choices.length}
      {#each choices as choice, i (choice.label)}
        {#if i === 0}
          <button bind:this={action} class="btn btn-small" class:btn-danger={danger} aria-busy={busy} disabled={busy} onclick={choice.run}>{choice.label}</button>
        {:else}
          <button class="btn btn-small" class:btn-danger={danger} disabled={busy} onclick={choice.run}>{choice.label}</button>
        {/if}
      {/each}
    {:else}
      <button bind:this={action} class="btn btn-small" class:btn-danger={danger} aria-busy={busy} disabled={busy} onclick={onconfirm}>{confirmLabel}</button>
    {/if}
    <button class="btn btn-quiet btn-small" disabled={busy} onclick={oncancel}>{cancelLabel ?? t('Cancel')}</button>
  </div>
</div>

<style>
  .inline-confirm {
    text-align: left;
  }

  .inline-confirm.compact {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 0.8rem;
    padding: 0.45rem 0.6rem 0.45rem 0.8rem;
  }

  p {
    margin: 0;
    overflow-wrap: anywhere;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
  }
</style>
