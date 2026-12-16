<script lang="ts" module>
  /** The rail's width, which the panel and the route's room leave free at the window's edge. */
  import { relay } from '../lib/design';
  export const railWidth = relay ? '3.75rem' : '5rem';
</script>

<script lang="ts">
  import { MessagesSquare, Files, SquarePen, type IconNode } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import { app, type PanelTab } from '../lib/store.svelte';
  import Icon from './Icon.svelte';

  const openQuestions = $derived(
    (app.state?.questions ?? []).filter((q) => q.status === 'unanswered' || q.status === 'suggested' || (q.choice === 'accept' && !q.returned)).length,
  );

  // What accompanies the reading, in the side panel's order (ADR 0017): Questions, used most; Source; Notes.
  const views: { tab: PanelTab; label: () => string; title: () => string; icon: IconNode }[] = [
    { tab: 'questions', label: () => t('Questions'), title: () => t('Questions'), icon: MessagesSquare },
    { tab: 'source', label: () => t('Source'), title: () => t('Source reader (s)'), icon: Files },
    { tab: 'notes', label: () => t('Notes'), title: () => t('Notes'), icon: SquarePen },
  ];

  // The side panel's views are switched only from here: picking another view swaps it, picking the open one closes the panel.
  // In Studio only Source opens beside it; Questions and Notes go back to Learn (ADR 0017).
  const showing = (tab: PanelTab) => app.panelShown && app.panelTab === tab;
  function toggle(tab: PanelTab) {
    if (showing(tab)) app.panelOpen = false;
    else app.openPanel(tab);
  }
</script>

<!-- At the window's right edge, beside the panel it opens, as an editor keeps its views: icons, named by their tooltips. -->
<nav id="panel-rail" class="rail" aria-label={t('Questions and sources')}>
  {#each views as view (view.tab)}
    <button
      id="toggle-{view.tab}"
      class="view"
      aria-controls="auxiliary"
      aria-pressed={showing(view.tab)}
      aria-label={view.label()}
      title={view.title()}
      aria-keyshortcuts={view.tab === 'questions' ? '/' : view.tab === 'source' ? 's' : 'n'}
      onclick={() => toggle(view.tab)}
    >
      <Icon icon={view.icon} size={21} />
      {#if !relay}<span class="caption">{view.label()}</span>{/if}
      {#if view.tab === 'questions' && openQuestions}<span class="count">{openQuestions}</span>{/if}
    </button>
  {/each}
</nav>

<style>
  .rail {
    /* Above an overlaid panel, so the panel slides out from behind it. */
    position: relative;
    z-index: 31;
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 0.25rem;
    width: var(--side-rail);
    padding: 0.5rem 0.3rem;
    border-left: 1px solid var(--rule);
    background: var(--sheet);
  }

  .view {
    position: relative;
    display: grid;
    place-items: center;
    padding: 0.6rem 0;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--pencil);
    cursor: pointer;
    transition:
      color var(--quick) ease,
      background-color var(--quick) ease;
  }

  .view {
    --glyph-ground: var(--sheet);
  }

  .view:hover,
  .view[aria-pressed='true'] {
    --glyph-ground: var(--accent-wash);
    background: var(--accent-wash);
    color: var(--accent);
  }

  /* The open view also carries a bar on the side its panel opens from. */
  .view[aria-pressed='true']::before {
    content: '';
    position: absolute;
    top: 0.5rem;
    bottom: 0.5rem;
    left: -0.3rem;
    width: 2px;
    border-radius: var(--radius-pill);
    background: var(--accent);
  }

  .count {
    position: absolute;
    top: 0.1rem;
    right: 0;
    min-width: 1.1rem;
    padding: 0 0.3rem;
    border-radius: var(--radius-pill);
    background: var(--marker);
    color: #2a2208;
    font-size: var(--step--2);
    font-weight: 600;
    line-height: 1.1rem;
    text-align: center;
  }
</style>
