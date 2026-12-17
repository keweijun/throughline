<script lang="ts">
  import { t, locale, diagnostic } from './lib/i18n.svelte';
  import { onMount, untrack } from 'svelte';
  import { app } from './lib/store.svelte';
  import { studio } from './lib/studio.svelte';
  import { panelCoversLesson } from './lib/media';
  import { scrollStageByKey } from './lib/stage';
  import { saveScreen, scrollToSpot, spotOf, type ScrollSpot, type Screen } from './lib/screen';
  import TopBar from './components/TopBar.svelte';
  import RouteRail from './components/RouteRail.svelte';
  import ConceptPage from './components/ConceptPage.svelte';
  import ChapterPage from './components/ChapterPage.svelte';
  import ReviewPage from './components/ReviewPage.svelte';
  import StudioPage from './components/StudioPage.svelte';
  import SidePanel from './components/SidePanel.svelte';
  import SelectionAsk from './components/SelectionAsk.svelte';
  import ContextMenu from './components/ContextMenu.svelte';
  import SettingsDialog from './components/SettingsDialog.svelte';
  import PanelRail from './components/PanelRail.svelte';
  import AppSidebar from './components/AppSidebar.svelte';
  import CitationPeek from './components/CitationPeek.svelte';
  import Help from './components/Help.svelte';
  import Search from './components/Search.svelte';
  import ErrorToast from './components/ErrorToast.svelte';
  import Library from './components/Library.svelte';
  import Welcome from './components/Welcome.svelte';

  onMount(() => {
    void app.sync().then(handOver);
    void app.loadSeen();
    app.connect();
    // A quiet check at launch: a newer version only marks Settings, and a failure shows nothing.
    app.checkForUpdate().catch(() => {});
    app.resumeUpdate().catch(() => {});
    // The update this tab waited for reloaded it: About says what was installed.
    if (app.updated) {
      app.settingsPane = 'about';
      app.settingsOpen = true;
    }
  });

  // A course action in the library asks this course's Studio: fill it in once the course has loaded.
  async function handOver() {
    // The stash names the course by its folder, which the library knows; it may not have loaded with the course.
    if (!app.library) await app.loadLibrary(true);
    const handed = app.takeStudioHandoff();
    if (!handed) return;
    // The chat that made this course carries on here; a request starts a new chat with it filled in.
    if (handed.thread) return app.showStudio({ thread: handed.thread, focus: true });
    app.drafts.set('studio:new', studio.handoff(handed.prompt));
    app.showStudio({ focus: true });
  }

  // Going to Studio and back returns Learn or Review to where the learner was on it. The stage is one scroller for every
  // place, so without this the page came back at whatever offset Studio had last been scrolled to. Each view of Review
  // (its home, a session, a sheet) is a place of its own here.
  const place = $derived(
    app.libraryOpen
      ? 'library'
      : app.courseOpen
        ? 'studio'
        : app.reviewOpen
          ? `review:${app.drillOpen ?? `${app.reviewTab}:${app.sheetOpen ?? ''}`}`
          : `learn:${app.viewingChapter ?? app.viewing ?? app.currentId}`,
  );
  let scrolled = { place: '', top: 0 };
  let left: { place: string; top: number } | null = null;
  let shown = '';
  $effect(() => {
    if (!stage) return;
    const node = stage;
    const keep = () => {
      scrolled = { place: untrack(() => place), top: node.scrollTop };
      noteScroll();
    };
    node.addEventListener('scroll', keep, { passive: true });
    return () => node.removeEventListener('scroll', keep);
  });
  $effect(() => {
    const now = place;
    untrack(() => {
      const before = shown;
      shown = now;
      if (now === 'studio' && before) left = { place: before, top: scrolled.place === before ? scrolled.top : 0 };
      else if (before === 'studio' && left?.place === now) stage?.scrollTo({ top: left.top, behavior: 'instant' });
    });
  });

  // A reload reopens a course as the learner left it in this browser (lib/screen.ts): the store restores the place,
  // what it showed and the side panel with the state, and the scroll comes back here once the page is drawn. What is
  // on screen is saved as it changes, and the scroll a moment after scrolling stops and when the page goes away.
  const screen = $derived.by((): Screen | null => {
    if (!app.state || app.libraryOpen) return null;
    const source = app.source;
    return {
      place: app.courseOpen ? 'studio' : app.reviewOpen ? 'review' : 'learn',
      section: app.viewing,
      chapter: app.viewingChapter,
      review: { tab: app.reviewTab, drill: app.drillOpen, sheet: app.sheetOpen },
      thread: studio.threadId,
      panel: {
        open: app.panelOpen,
        tab: app.panelTab,
        list: app.sourceList,
        source: source
          ? { source_id: source.source_id, revision: source.revision, unit_id: app.sourcePage ? `page-${app.sourcePage}` : source.unit_id }
          : null,
      },
      // Only a thread on screen: one that opened by itself in a closed panel, while it was answered, is not kept.
      question: app.panelShown && app.panelTab === 'questions' ? app.openQuestion : null,
    };
  });
  let spot: ScrollSpot | null = null;
  /** The restored scroll is being held while the page is drawn; the learner's own scrolling ends it. */
  let settling = false;
  function saveScreenNow() {
    const id = app.state?.course.id;
    const now = untrack(() => screen);
    if (id && now) saveScreen(id, { ...now, ...(spot ? { scroll: spot } : {}) });
  }
  // Before the first save, so it saves the restored scroll rather than none.
  $effect(() => {
    const node = stage;
    if (!node || !app.state) return;
    untrack(() => {
      const target = app.restoredScroll;
      app.restoredScroll = null;
      if (target && target.view === place) settle(node, target);
    });
  });
  $effect(() => {
    if (screen) untrack(saveScreenNow);
  });
  let scrollTimer: ReturnType<typeof setTimeout> | undefined;
  function noteScroll() {
    if (settling) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(takeSpot, 250);
  }
  /** Studio does not scroll the stage, so only Learn and Review keep a spot. */
  function takeSpot() {
    const view = untrack(() => place);
    if (!stage || settling || !/^(learn|review):/.test(view)) return;
    spot = spotOf(stage, view);
    saveScreenNow();
  }
  onMount(() => {
    const leave = () => {
      clearTimeout(scrollTimer);
      takeSpot();
    };
    addEventListener('pagehide', leave);
    return () => removeEventListener('pagehide', leave);
  });
  /** Holds the restored spot while the page is drawn (lessons, figures and fonts settle after the first frame), until
   * the learner moves the page themselves, the view changes, or a few seconds pass. */
  function settle(node: HTMLElement, target: ScrollSpot) {
    settling = true;
    spot = target;
    const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const apply = () => (untrack(() => place) === target.view ? scrollToSpot(node, target) : stop());
    const observer = new ResizeObserver(apply);
    const timer = setTimeout(stop, 4000);
    function stop() {
      if (!settling) return;
      settling = false;
      observer.disconnect();
      clearTimeout(timer);
      for (const input of inputs) removeEventListener(input, stop, true);
    }
    observer.observe(node.firstElementChild ?? node);
    for (const input of inputs) addEventListener(input, stop, { capture: true, passive: true });
    requestAnimationFrame(apply);
  }

  const studyingNow = $derived(!!app.state && !app.libraryOpen);

  // The route folds when the reading column has no room beside it (an open side panel, a narrow window), and is a
  // drawer on a phone. The stage is measured rather than queried in CSS so the rail, its capsule and the grid agree.
  // It is measured for the width it is heading to: a docked side panel counts at its full width while it slides in or
  // out, so the route folds or unfolds as the panel starts to move rather than partway through.
  let expanded = $state(false);
  let sidebar: AppSidebar;
  let stage = $state<HTMLElement>();
  let room = $state(Infinity);
  $effect(() => {
    if (!stage) return;
    const workspace = stage.parentElement!;
    const scrollbar = () => stage!.offsetWidth - stage!.clientWidth;
    // The rail at the window's edge is never room for the reading column.
    const rail = () => document.getElementById('panel-rail')?.offsetWidth ?? 0;
    const observer = new ResizeObserver(() => (room = workspace.clientWidth - scrollbar() - rail()));
    observer.observe(stage);
    observer.observe(workspace);
    const phone = matchMedia('(max-width: 56rem)');
    const update = () => (app.phone = phone.matches);
    update();
    phone.addEventListener('change', update);
    return () => {
      observer.disconnect();
      phone.removeEventListener('change', update);
    };
  });
  $effect(() => {
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const docked = app.state && !app.libraryOpen && app.panelShown && !panelCoversLesson();
    app.stageNarrow = room - (docked ? app.panelWidth : 0) < 68.5 * rem;
  });

  // Apart from the title, which reads the whole state: setting `lang`, even to the same value, restyles the whole page.
  $effect(() => {
    document.documentElement.lang = locale.language;
  });

  const pageTitle = $derived(app.state && !app.libraryOpen ? `${app.state.course.title} · ${t('Throughline')}` : t('Throughline'));
  $effect(() => {
    document.title = pageTitle;
  });

  function step(offset: number) {
    const route = app.state?.curriculum.route ?? [];
    const next = route[route.indexOf(app.viewingId ?? '') + offset];
    if (next) app.view(next);
  }

  // Search opens with Shift pressed twice on its own, as in JetBrains IDEs, or with Ctrl+K (⌘K on a Mac).
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  let shiftAlone = false;
  let shiftAt = 0;
  const searchable = () => !!app.state && !app.libraryOpen && !app.searchOpen;

  function onKeyUp(event: KeyboardEvent) {
    if (event.key !== 'Shift' || !shiftAlone) return;
    shiftAlone = false;
    if (event.timeStamp - shiftAt < 400 && searchable()) {
      shiftAt = 0;
      app.searchOpen = true;
    } else shiftAt = event.timeStamp;
  }

  function onKey(event: KeyboardEvent) {
    shiftAlone = event.key === 'Shift' && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey;
    if (event.key.toLowerCase() === 'k' && (mac ? event.metaKey : event.ctrlKey) && !event.altKey && !event.shiftKey && searchable()) {
      event.preventDefault();
      app.searchOpen = true;
      return;
    }
    if (event.key === 'Escape') {
      if (app.routeOpen) app.routeOpen = false;
      else if (expanded && (event.target as HTMLElement).closest('#app-sidebar')) sidebar.close();
      else if (app.libraryOpen && app.state && !(event.target as HTMLElement).closest('dialog')) app.libraryOpen = false;
      else if (app.panelShown && panelCoversLesson()) app.panelOpen = false;

      return;
    }
    if (scrollStageByKey(event)) return;
    const target = event.target as HTMLElement;
    if (app.libraryOpen || event.metaKey || event.ctrlKey || event.altKey || target.closest('input, textarea, select, [contenteditable], dialog')) return;
    if (event.key === '/') {
      event.preventDefault();
      app.openPanel('questions');
      requestAnimationFrame(() => document.getElementById('question-input')?.focus());
    } else if (event.key === '[') step(-1);
    else if (event.key === ']') step(1);
    else if (event.key === 's') app.panelShown && app.panelTab === 'source' ? (app.panelOpen = false) : app.openPanel('source');
    else if (event.key === 'n') app.panelShown && app.panelTab === 'notes' ? (app.panelOpen = false) : app.openPanel('notes');
    else if (event.key === 'r') app.toggleRoute();
    else if (event.key === 'd') app.studioShown ? (app.courseOpen = false) : app.showStudio({ focus: true });
    else if (event.key === 'c') (document.getElementById('continue-step') as HTMLButtonElement | null)?.click();
    else if (event.key === '?') app.helpOpen = true;
  }
</script>

<svelte:window onkeydown={onKey} onkeyup={onKeyUp} onpointerdown={() => (shiftAlone = false)} />

<!-- The app's own sidebar on the left, in the library and in a course alike; beside it the page, with the course's
     places above it and the side panel's rail at the right edge. -->
<div class="shell">
<AppSidebar bind:this={sidebar} bind:expanded />
<div
  class="main-col"
  style:--topbar={studyingNow ? undefined : '0px'}
  style:--panel="{app.panelWidth}px"
>
<TopBar />

<!-- The stage scrolls on its own, so its scrollbar ends where the side panel begins. -->
<div class="workspace">
<div id="stage" class="stage" bind:this={stage}>
<div class="layout" class:folded={app.folded && !app.libraryOpen} class:own-width={app.courseOpen || app.libraryOpen || app.reviewOpen}>
  {#if app.signedOut}
    <main id="main" class="loading" role="alert">
      <h1 class="signed-out">{t('Open Throughline from its launcher')}</h1>
      <p>{t('This browser is not signed in to Throughline. Open it from the Throughline launcher, or run "throughline open" in a terminal, and this page opens signed in. This keeps other people on this computer out of your courses.')}</p>
    </main>
  {:else if app.libraryOpen}
    <Library />
  {:else if app.state}
    <div class="scrim" class:visible={app.routeOpen} onclick={() => (app.routeOpen = false)} aria-hidden="true"></div>
    <!-- Studio shows the whole route in its chapter strip, and Review has its own scope picker, so the rail steps aside
         for those places. -->
    {#if !app.courseOpen && !app.reviewOpen}<RouteRail />{/if}
    <main id="main">
      {#if app.courseOpen}
        <StudioPage />
      {:else if app.reviewOpen}
        <ReviewPage />
      {:else if app.viewingChapter}
        {#key app.viewingChapter}
          <ChapterPage chapterId={app.viewingChapter} />
        {/key}
      {:else}
        {#key app.viewingId}
          <ConceptPage conceptId={app.viewingId} />
        {/key}
      {/if}
    </main>
  {:else if app.stateError}
    <main id="main" class="loading" role="alert">
      <p class="problem error-message">{t('This course could not be opened: {error}', { error: diagnostic(app.stateError) })}</p>
      <button class="btn btn-small" onclick={() => app.retryLoad()}>{t('Try again')}</button>
    </main>
  {:else if !app.error}
    <main id="main" class="loading opening-line" aria-busy="true">
      <p>{t("Opening your course…")}</p>
    </main>
  {/if}
</div>
</div>
{#if app.state && !app.libraryOpen}
  <SidePanel />
  <PanelRail />
{/if}
</div>
</div>
</div>

<SelectionAsk />
<SettingsDialog />
<CitationPeek />
<Help />
<Welcome />
<Search />
<ErrorToast />
<ContextMenu />

<style>
  .shell {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .main-col {
    position: relative;
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  /* The side panel slides in and out past the window's edge, which must not scroll the window sideways. */
  .workspace {
    display: flex;
    flex: 1;
    min-height: 0;
    overflow: clip;
  }

  /* The stable gutter keeps the centred layout from shifting when a page is too short to scroll. */
  .stage {
    flex: 1;
    min-width: 0;
    overflow-x: hidden;
    overflow-y: auto;
    scrollbar-gutter: stable;
    scroll-padding-top: 1rem;
  }

  /* The route stays against the app rail as the reading sheet centres in the remaining space. */
  .layout {
    display: grid;
    grid-template-columns: var(--rail) minmax(0, 1fr);
    align-items: start;
    transition: grid-template-columns var(--move) var(--ease-in-out);
  }

  @media (prefers-reduced-motion: reduce) {
    .layout {
      transition: none;
    }
  }

  .layout.folded {
    grid-template-columns: var(--rail-folded) minmax(0, 1fr);
  }

  .layout.own-width {
    grid-template-columns: minmax(0, 1fr);
  }

  main {
    min-width: 0;
    padding: 2.5rem clamp(1rem, 4vw, 3.5rem) 6rem;
  }

  .layout:not(.own-width) main {
    padding: 1.35rem clamp(0.75rem, 2vw, 2rem) 4rem;
  }

  .layout:not(.own-width) main > :global(.page) {
    max-width: calc(var(--measure) + 8rem);
    margin-inline: auto;
    padding: 2.5rem clamp(2.5rem, 4vw, 4rem) 5rem;
    background: var(--sheet);
    border-radius: var(--radius-l);
    box-shadow: 0 0 0 1px var(--shadow-near), var(--shadow);
  }

  main:has(> :global(.page.filling)) {
    padding: 0;
  }

  .loading {
    grid-column: 1 / -1;
    color: var(--pencil);
    text-align: center;
  }

  .loading::before {
    width: 8rem;
    margin: 1rem auto;
  }

  .signed-out {
    margin-bottom: 0.6rem;
    color: var(--ink);
    font-size: var(--step-1);
  }

  .loading:has(.signed-out) p {
    max-width: 34rem;
    margin-inline: auto;
  }

  .scrim {
    display: none;
  }

  @media (max-width: 56rem) {
    .shell {
      padding-left: var(--sidebar);
    }

    .layout.folded,
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }

    .layout:not(.own-width) main {
      padding: 0;
    }

    .layout:not(.own-width) main > :global(.page) {
      padding: 1.5rem 1rem 4rem 2rem;
      border-radius: 0;
    }

    .scrim {
      display: block;
      position: fixed;
      inset: var(--topbar) 0 0;
      z-index: 30;
      background: var(--scrim);
      opacity: 0;
      visibility: hidden;
      transition:
        opacity var(--move) var(--ease-out),
        visibility 0s linear var(--move);
    }

    .scrim.visible {
      opacity: 1;
      visibility: visible;
      transition:
        opacity var(--move) var(--ease-out),
        visibility 0s;
    }
  }
</style>
