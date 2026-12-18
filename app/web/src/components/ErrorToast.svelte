<script lang="ts">
  import Icon from './Icon.svelte';
  import { CircleAlert, X } from 'lucide';
  import { t, diagnostic } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';

  let toast = $state<HTMLElement>();
  let shown: string | null = null;
  // The last error stays written in the toast while it fades out after being dismissed.
  let message = $state<string | null>(null);

  // An error floats near the window's top, below the course's places, rather than pushing the page down, and stays until dismissed. A manual
  // popover sits in the top layer, so it also shows above the Settings dialog; reopening it when a new error arrives
  // puts it back above anything shown since, such as a dialog opened after the last error.
  $effect(() => {
    if (!toast) return;
    const error = app.error;
    const open = toast.matches(':popover-open');
    if (!error) {
      if (open) toast.hidePopover();
    } else if (error !== shown) {
      message = error;
      if (open) toast.hidePopover();
      toast.showPopover();
    }
    shown = error;
  });
</script>

<div class="toast popover" popover="manual" role="alert" bind:this={toast}>
  {#if message}
    <span class="mark" aria-hidden="true">
      <Icon icon={CircleAlert} size={16} />
    </span>
    <p class="text">{diagnostic(message)}</p>
    <button class="close btn btn-round btn-small btn-quiet btn-close" onclick={() => (app.error = null)} aria-label={t('Dismiss')}>
      <Icon icon={X} size={16} />
    </button>
  {/if}
</div>

<style>
  .toast {
    position: fixed;
    inset: calc(var(--topbar) + 0.75rem) 0 auto;
    margin: 0 auto;
    display: none;
    align-items: flex-start;
    gap: 0.7rem;
    width: fit-content;
    max-width: min(28rem, calc(100vw - 2rem));
    padding: 0.7rem 0.6rem 0.7rem 0.85rem;
    border: 1px solid color-mix(in srgb, var(--danger) 35%, var(--rule));
    font-size: var(--step-0);
  }

  .toast:popover-open {
    display: flex;
    animation: enter-drop var(--settle) var(--ease-out);
  }

  @media (prefers-reduced-motion: reduce) {
    .toast:popover-open {
      animation: none;
    }
  }

  .mark {
    flex: none;
    display: grid;
    place-items: center;
    width: 1.25rem;
    height: 1.25rem;
    margin-top: 0.05rem;
    border-radius: 50%;
    background: var(--danger-wash);
    color: var(--danger);
  }

  .text {
    flex: 1;
    min-width: 0;
    margin: 0;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  .close {
    margin: -0.2rem 0 0 0.2rem;
  }
</style>
