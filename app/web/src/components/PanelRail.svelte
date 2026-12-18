<script lang="ts">
  import { MessagesSquare, Files, Search, SquarePen, type IconNode } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import { reader as app, type PanelTab } from '../lib/reader.svelte';
  import Icon from './Icon.svelte';
  import { course } from '../lib/course.svelte';

  // Hide a clicked tool's tip until the pointer leaves so it cannot cover the panel controls.
  let activated = $state<PanelTab | 'search' | null>(null);
  const openQuestions = $derived(app.openQuestions);

  // What accompanies the reading, in the side panel's order (ADR 0017): Questions, used most; Source; Notes.
  const all: { tab: PanelTab; label: () => string; key: string; icon: IconNode }[] = [
    { tab: 'questions', label: () => t('Questions'), key: '/', icon: MessagesSquare },
    { tab: 'source', label: () => t('Source'), key: 's', icon: Files },
    { tab: 'notes', label: () => t('Notes'), key: 'n', icon: SquarePen },
  ];
  const views = $derived(all.filter((view) => app.tabs.includes(view.tab)));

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
      class="view rail-tool"
      aria-controls="auxiliary"
      aria-pressed={showing(view.tab)}
      aria-label={view.label()}
      data-tip={view.label() + '  ' + view.key}
      aria-keyshortcuts={view.key}
      class:activated={activated === view.tab}
      onpointerdown={() => (activated = view.tab)}
      onpointerleave={() => (activated = null)}
      onclick={() => toggle(view.tab)}
    >
      <Icon icon={view.icon} />
      {#if view.tab === 'questions' && openQuestions}<span class="count badge">{openQuestions}</span>{/if}
    </button>
  {/each}
  <button id="open-search" class="view rail-tool"
    aria-label={t('Search this course')} aria-keyshortcuts="Control+k Meta+k"
    data-tip={t('Search this course (Shift Shift)')}
    class:activated={activated === 'search'}
    onpointerdown={() => (activated = 'search')}
    onpointerleave={() => (activated = null)}
    onclick={() => (course.searchOpen = true)}>
    <Icon icon={Search} />
  </button>
</nav>

<style>
  .rail {
    /* Above an overlaid panel, so the panel slides out from behind it. */
    position: relative;
    z-index: 31;
    display: flex;
    flex: none;
    flex-direction: column;
    gap: 0.75rem;
    width: var(--side-rail);
    padding: 1rem var(--inset);
    --inset: min(0.5rem, (var(--side-rail) - var(--tool-size)) / 2);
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
    color: var(--ink-soft);
    width: var(--tool-size);
    height: var(--tool-size);
    cursor: pointer;
  }

  .view.activated:not(:focus-visible)::after {
    display: none;
  }

  .view:hover,
  .view[aria-pressed='true'] {
    background: var(--accent-wash);
    color: var(--accent);
  }

  /* The open view also carries a bar on the side its panel opens from. */
  .view[aria-pressed='true']::before {
    content: '';
    position: absolute;
    top: 0.5rem;
    bottom: 0.5rem;
    left: calc(-1 * var(--inset));
    width: 3px;
    border-radius: var(--radius);
    background: var(--accent);
  }

  .count {
    position: absolute;
    top: 0.1rem;
    right: 0;
    min-width: 1.1rem;
    padding: 0 0.3rem;
    justify-content: center;
    background: var(--marker);
    color: #2a2208;
    line-height: 1.1rem;
    text-align: center;
  }
</style>
