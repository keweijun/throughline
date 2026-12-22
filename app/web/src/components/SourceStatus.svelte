<script lang="ts">
  import { Info } from 'lucide';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { dismissOn, placeInWindow } from '../lib/floating';

  /**
   * "Not checked yet" beside a source's title. Clicking it says what that means and offers to have the place checked,
   * in a small pop-up over the page, so the document under it never moves.
   */
  let { oncheck }: { oncheck?: () => void } = $props();

  const uid = $props.id();
  let open = $state(false);
  let root = $state<HTMLElement>();
  let button = $state<HTMLButtonElement>();
  let card = $state<HTMLElement>();

  function close() {
    // Hiding what has the focus would lose it.
    if (card?.contains(document.activeElement)) button?.focus();
    open = false;
  }

  // In the top layer, so the panel it stands in neither cuts it off nor scrolls for it.
  $effect(() => {
    if (!open || !card || !button) return;
    const node = card;
    node.showPopover();
    const chip = button.getBoundingClientRect();
    const place = placeInWindow({ x: chip.left, y: chip.bottom + 6, above: chip.top - 6 }, node.getBoundingClientRect());
    node.style.left = `${place.left}px`;
    node.style.top = `${place.top}px`;
    const undo = dismissOn(() => root, close);
    addEventListener('resize', close);
    return () => {
      undo();
      removeEventListener('resize', close);
      if (node.isConnected) node.hidePopover();
    };
  });
</script>

<span bind:this={root}>
  <button bind:this={button} class="chip chip-caution" aria-haspopup="dialog" aria-expanded={open} aria-controls="{uid}-card" onclick={() => (open ? close() : (open = true))}>
    {t('Not checked yet')}
    <Icon icon={Info} size={12} />
  </button>
  <div bind:this={card} id="{uid}-card" class="card-about popover" popover="manual" role="dialog" aria-label={t('Not checked yet')}>
    <p>{t('Not yet checked against the original. Compare formulas and figures with the page itself. Select text to ask about it.')}</p>
    {#if oncheck}
      <button class="btn btn-small" onclick={() => { close(); oncheck(); }}>{t('Check this location in Studio')}</button>
    {/if}
  </div>
</span>

<style>
  .chip {
    border: 0;
    font-family: inherit;
    cursor: pointer;
  }

  .chip:hover,
  .chip[aria-expanded='true'] {
    box-shadow: inset 0 0 0 1px var(--caution);
  }

  .card-about {
    position: fixed;
    inset: auto;
    width: min(20rem, calc(100vw - 1rem));
    margin: 0;
    padding: 0.8rem 0.9rem;
    font-size: var(--step--1);
    line-height: 1.5;
  }

  .card-about:popover-open {
    animation: enter-pop var(--quick) var(--ease-out);
    display: grid;
    justify-items: start;
    gap: 0.65rem;
  }

  p {
    margin: 0;
    color: var(--ink-soft);
  }
</style>
