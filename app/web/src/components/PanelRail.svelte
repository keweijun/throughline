<script lang="ts">
  import { CircleHelp, Files, MessagesSquare, Search, Settings, SquarePen, type IconNode } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import { reader as app, type PanelTab } from '../lib/reader.svelte';
  import Icon from './Icon.svelte';
  import { course } from '../lib/course.svelte';

  let { studying, local }: { studying: boolean; local: boolean } = $props();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);

  const updateStatus = $derived.by(() => {
    if (course.updating?.failed) return t('Update failed');
    if (course.updating) return t('Updating · {percent}%', { percent: Math.round(course.updating.progress) });
    if (course.update?.available) return t('Version {latest} is available. Open About to update.', { latest: course.update.latest });
    return undefined;
  });

  function openSettings() {
    if (updateStatus) course.settingsPane = 'about';
    course.settingsOpen = true;
  }

  // Hide a clicked tool's tip until the pointer leaves so it cannot cover the panel controls.
  let activated = $state<PanelTab | 'search' | null>(null);
  const openQuestions = $derived(app.openQuestions);

  // What accompanies the reading, in the side panel's order (ADR 0017): Source, where the lesson comes from; Questions;
  // Notes.
  const all: { tab: PanelTab; label: () => string; icon: IconNode }[] = [
    { tab: 'source', label: () => t('Source'), icon: Files },
    { tab: 'questions', label: () => t('Questions'), icon: MessagesSquare },
    { tab: 'notes', label: () => t('Notes'), icon: SquarePen },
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
<nav id="panel-rail" class="rail" class:library={!studying} aria-label={local ? t('Throughline') : t('Questions and sources')}>
  {#if studying}
    {#each views as view (view.tab)}
      <button
        id="toggle-{view.tab}"
        class="view rail-tool"
        aria-controls="auxiliary"
        aria-pressed={showing(view.tab)}
        aria-label={view.label()}
        data-tip={view.label()}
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
      data-tip={t('Search this course') + '  ' + (mac ? '⌘K' : 'Ctrl+K')}
      class:activated={activated === 'search'}
      onpointerdown={() => (activated = 'search')}
      onpointerleave={() => (activated = null)}
      onclick={() => (course.searchOpen = true)}>
      <Icon icon={Search} />
    </button>
  {/if}
  {#if local}
    <div class="utilities">
      <button id="open-help" class="view rail-tool" aria-label={t('Help')}
        data-tip={t('Help')} onclick={() => (course.helpOpen = true)}>
        <Icon icon={CircleHelp} />
      </button>
      <button id="open-settings" class="view rail-tool" aria-label={t('Settings')}
        aria-describedby={updateStatus ? 'update-status' : undefined} data-tip={updateStatus ? t('Settings') + ' · ' + updateStatus : t('Settings')}
        onclick={openSettings}>
        <Icon icon={Settings} />
        {#if course.updating?.failed}
          <span class="warning" aria-hidden="true">!</span>
        {:else if course.updating}
          <svg class="progress" aria-hidden="true" viewBox="0 0 36 36">
            <circle cx="18" cy="18" r="16" stroke="var(--rule)" />
            <circle cx="18" cy="18" r="16" pathLength="100" stroke="var(--accent)" stroke-linecap="round"
              stroke-dasharray="100" stroke-dashoffset={100 - course.updating.progress} />
          </svg>
        {:else if course.update?.available}
          <span class="dot" aria-hidden="true"></span>
        {/if}
      </button>
      {#if updateStatus}<span class="visually-hidden" id="update-status">{updateStatus}</span>{/if}
    </div>
  {/if}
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

  /* In the library the rail holds only Help and Settings, fixed in the corner: it takes no width, so the page's
     scrollbar sits at the window's edge rather than in an empty strip (--inset still lines the corner up). */
  .rail.library {
    width: 0;
    padding: 0;
    border: 0;
    background: transparent;
  }

  /* Help and Settings stay in the window's top-right corner, level with the top bar, in a course and in the library
     alike, as most apps keep them; the rail below holds only what opens beside the reading. */
  .utilities {
    position: fixed;
    top: 0;
    right: 0;
    height: var(--topbar);
    display: flex;
    align-items: center;
    gap: 0.25rem;
    /* Settings sits right above the rail's icons, which start one border and one inset in from the rail's left edge. */
    padding-inline: 0 calc(var(--side-rail) - 1px - var(--inset) - var(--tool-size));
  }

  .dot, .warning {
    position: absolute;
    top: .375rem;
    right: .375rem;
    border-radius: 50%;
    background: var(--accent);
    width: .5rem;
    height: .5rem;
    box-shadow: 0 0 0 2px var(--sheet);
  }

  .warning {
    top: .125rem;
    right: .125rem;
    display: grid;
    place-items: center;
    width: .875rem;
    height: .875rem;
    font: 700 var(--step--2)/1 var(--sans);
    color: var(--sheet);
    background: var(--caution);
  }

  .progress {
    position: absolute;
    width: 2.25rem;
    height: 2.25rem;
    fill: none;
    stroke-width: 2.5;
    transform: rotate(-90deg);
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

  /* The library list scrolls under these: a disc of the page's ground keeps them readable over a cover, and between
     them the page and its scrollbar still take the pointer. */
  .library .utilities {
    pointer-events: none;
  }

  .library .view {
    pointer-events: auto;
  }

  .library .view:not(:hover) {
    background: radial-gradient(circle closest-side, var(--ground) 80%, transparent 84%);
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
