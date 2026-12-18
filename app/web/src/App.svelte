<script lang="ts">
  import { t, locale, diagnostic } from './lib/i18n.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { course as app, courseLanguage, rememberLanguage } from './lib/course.svelte';
  import { live } from './lib/live.svelte';
  import { studio } from './lib/studio.svelte';
  import { scrollStageByKey } from './lib/stage';
  import TopBar from './components/TopBar.svelte';
  import RouteRail from './components/RouteRail.svelte';
  import ConceptPage from './components/ConceptPage.svelte';
  import ChapterPage from './components/ChapterPage.svelte';
  import ReviewPage from './components/ReviewPage.svelte';
  import StudioPage from './components/StudioPage.svelte';
  import ContextMenu from './components/ContextMenu.svelte';
  import SettingsDialog from './components/SettingsDialog.svelte';
  import Help from './components/Help.svelte';
  import Search from './components/Search.svelte';
  import Library from './components/Library.svelte';
  import Welcome from './components/Welcome.svelte';
  import { drafts } from './lib/drafts.svelte';
  import { seen } from './lib/seen.svelte';
  import { connectReader, reviewShown, showStudio, studioShown } from './lib/places.svelte';
  import { learning } from './lib/learning.svelte';
  import AppSidebar from './components/AppSidebar.svelte';
  import ErrorToast from './components/ErrorToast.svelte';
  import SidePanel from './components/SidePanel.svelte';
  import SelectionAsk from './components/SelectionAsk.svelte';
  import PassagePeek from './components/PassagePeek.svelte';
  import PanelRail from './components/PanelRail.svelte';
  import CitationPeek from './components/CitationPeek.svelte';
  import { reader, type PanelTab } from './lib/reader.svelte';
  import { panelCoversLesson } from './lib/media';
  import { readScreen, saveScreen, scrollToSpot, spotOf, type ScrollSpot, type Screen } from './lib/screen';
  import { drawEverything } from './lib/inview';

  import { host } from './lib/host.svelte';

  // A host names the course it opens (`course`); locally the address or library does.
  // Local uses the course switcher. A host can request a sidebar here or mount its own outside the course.
  let { course: key, sidebar: withSidebar = false }: { course?: string; sidebar?: boolean } = $props();

  // A course action in the library asks this course's Studio: fill it in once the course has loaded.
  async function handOver() {
    if (!live.loaded || !host.offer.library) return;
    if (!app.library || !app.libraryCourse) await app.loadLibrary(true);
    const handed = app.takeStudioHandoff();
    if (!handed) return;
    studio.setScope('course');
    if (handed.thread) return showStudio({ thread: handed.thread, focus: true });
    drafts.set('studio:new', studio.handoff(handed.prompt));
    showStudio({ focus: true });
  }
  let screenFor = '';
  let screenRestored = $state(false);
  let restoredScroll = $state<ScrollSpot | null>(null);

  /** Comes back to what was on screen when this course was last open in this browser (`lib/screen.ts`). */
  function restoreScreen() {
    const id = app.id;
    if (!id || screenFor === id) return;
    screenFor = id;
    const saved = readScreen(id);
    if (saved && !app.courseOpen && !reviewShown()) {
      if (saved.chapter && app.chapters.some((c) => c.id === saved.chapter)) app.viewingChapter = saved.chapter;
      else if (saved.section && app.route.includes(saved.section)) {
        app.viewing = saved.section === app.currentId ? null : saved.section;
      }
      if (saved.review) learning.restoreReview(id, saved.review);
      // Studio comes back only where it is offered (a host may hide it, ADR seam "what the page offers").
      if (saved.place === 'studio' && host.offer.studio !== false) {
        app.courseOpen = true;
        if (saved.thread) studio.prefer(saved.thread);
      } else if (saved.place === 'review') {
        learning.reviewFor = id;
        learning.reviewOpen = true;
      }
      const panel = saved.panel;
      if (panel && reader.tabs.includes(panel.tab as PanelTab)) {
        reader.panelTab = panel.tab as PanelTab;
        reader.panelOpen = !!panel.open;
        reader.sourceList = !!panel.list;
        if (panel.source) void reader.openSource(panel.source, { restoring: true });
      }
      learning.openQuestion = saved.question ?? null;
      restoredScroll = saved.scroll ?? null;
    }
    screenRestored = true;
  }

  // Each course that loads, at launch or opened from the library later, comes back to its saved screen once.
  $effect(() => {
    const id = live.loaded ? app.id : null;
    untrack(() => {
      if (id && screenFor !== id) {
        screenRestored = false;
        restoreScreen();
      }
    });
  });

  onMount(() => {
    reader.onError = (message) => (app.error = message);
    connectReader();
    seen.load();
    void app.open(key).then(() => {
      if (live.loaded) restoreScreen();
      return handOver();
    });
    if (host.offer.library) {
      // A quiet check at launch: a newer version only marks Settings, and a failure shows nothing.
      app.checkForUpdate().catch(() => {});
      app.resumeUpdate().catch(() => {});
      // The update this tab waited for reloaded it: About says what was installed.
      if (app.updated) {
        app.settingsPane = 'about';
        app.settingsOpen = true;
      }
    }
    const leave = () => {
      clearTimeout(scrollTimer);
      takeSpot();
    };
    addEventListener('pagehide', leave);
    return () => {
      removeEventListener('pagehide', leave);
      live.close();
    };
  });
  // The place on screen, for a host that records where the learner is.
  $effect(() => {
    if (live.loaded) host.events.screen?.(place);
  });
  // Drafts are kept per course, and a course opened from the library picks up any stashed Studio hand-off.
  $effect(() => {
    drafts.open(live.key);
    if (live.loaded) void untrack(handOver);
  });

  // Going to Studio and back returns Learn or Review to where the learner was on it: the stage is one scroller for every place.
  const place = $derived(
    app.libraryOpen
      ? 'library'
      : app.courseOpen
        ? 'studio'
        : learning.reviewOpen
          ? `review:${learning.drillOpen ?? `${learning.reviewTab}:${learning.sheetOpen ?? ''}`}`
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
      else if (before === 'studio' && left?.place === now && stage) {
        // Lessons paint a frame after mounting, so hold the offset until the column reaches its full height.
        settle(stage, { view: now, top: left.top });
      }
    });
  });

  // A reload reopens a course as the learner left it in this browser (lib/screen.ts).
  // The screen is this browser's convenience (localStorage), never sent to the server, so a read-only viewer keeps one
  // too. Review and the open question are lane A's places: they add `review` and `question` here when they land.
  const screen = $derived.by((): Screen | null => {
    if (!live.loaded || !screenRestored) return null;
    const source = reader.source;
    return {
      place: app.courseOpen ? 'studio' : learning.reviewOpen ? 'review' : 'learn',
      section: app.viewing,
      chapter: app.viewingChapter,
      review: { tab: learning.reviewTab, drill: learning.drillOpen, sheet: learning.sheetOpen },
      thread: studio.threadId,
      panel: {
        open: reader.panelOpen,
        tab: reader.panelTab,
        list: reader.sourceList,
        source: source
          ? { source_id: source.source_id, revision: source.revision, unit_id: reader.sourcePage ? `page-${reader.sourcePage}` : source.unit_id }
          : null,
      },
      // Only a thread on screen: one that opened by itself in a closed panel, while it was answered, is not kept.
      question: reader.panelShown && reader.panelTab === 'questions' ? learning.openQuestion : null,
    };
  });
  let spot: ScrollSpot | null = null;
  let settling = false;
  let cancelSettle: (() => void) | null = null;
  function saveScreenNow() {
    const id = app.id;
    const now = untrack(() => screen);
    if (id && now) saveScreen(id, { ...now, ...(spot ? { scroll: spot } : {}) });
  }
  $effect(() => {
    const node = stage;
    if (!node || !live.loaded || !screenRestored) return;
    untrack(() => {
      const target = restoredScroll;
      restoredScroll = null;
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
  function takeSpot() {
    const view = untrack(() => place);
    if (!stage || settling || !/^(learn|review):/.test(view)) return;
    spot = spotOf(stage, view);
    saveScreenNow();
  }
  /** Holds a restored scroll offset while the page finishes painting (lessons, figures and fonts), until the learner
   * moves the page themselves, the view changes, or a few seconds pass. */
  function settle(node: HTMLElement, target: ScrollSpot) {
    cancelSettle?.();
    settling = true;
    spot = target;
    drawEverything(true);
    const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const apply = () => (untrack(() => place) === target.view ? scrollToSpot(node, target) : stop());
    const observer = new ResizeObserver(apply);
    const timer = setTimeout(stop, 4000);
    function stop() {
      if (!settling) return;
      settling = false;
      cancelSettle = null;
      drawEverything(false);
      observer.disconnect();
      clearTimeout(timer);
      for (const input of inputs) removeEventListener(input, stop, true);
    }
    cancelSettle = stop;
    observer.observe(node.firstElementChild ?? node);
    for (const input of inputs) addEventListener(input, stop, { capture: true, passive: true });
    apply();
    requestAnimationFrame(apply);
  }

  // Measurement hooks: ready once the first load is drawn, and the position the copy holds.
  $effect(() => {
    if (!live.loaded) return;
    void tick().then(() => requestAnimationFrame(() => (document.body.dataset.ready = '1')));
  });
  $effect(() => {
    document.body.dataset.position = app.currentId ?? '';
  });

  // The interface follows the course's language, unless the host keeps the person's own across their courses.
  $effect(() => {
    if (!host.keepsLanguage && live.loaded) {
      const lang = courseLanguage();
      locale.language = lang;
      rememberLanguage(lang);
    }
  });
  $effect(() => {
    document.documentElement.lang = locale.language;
  });
  const localTools = $derived(host.offer.library && !withSidebar && !app.signedOut);
  const studyingNow = $derived(live.loaded && !app.libraryOpen);
  const pageTitle = $derived(studyingNow && app.title ? `${app.title} · ${t('Throughline')}` : t('Throughline'));
  $effect(() => {
    document.title = pageTitle;
  });

  // The route folds when the reading column has no room beside it, and is a drawer on a phone.
  let expanded = $state(false);
  let sidebar = $state<AppSidebar>();
  let stage = $state<HTMLElement>();
  let room = $state(Infinity);
  $effect(() => {
    if (!stage) return;
    const workspace = stage.parentElement!;
    const scrollbar = () => stage!.offsetWidth - stage!.clientWidth;
    const observer = new ResizeObserver(() => (room = workspace.clientWidth - scrollbar()));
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
    // A docked side panel counts at its full width while it slides in or out (today's App.svelte).
    const docked = studyingNow && reader.panelShown && !panelCoversLesson();
    app.stageNarrow = room - (docked ? reader.panelWidth : 0) < 68.5 * rem;
  });


  function step(offset: number) {
    const next = app.route[app.routeIndex(app.viewingId) + offset];
    if (next) {
      learning.reviewOpen = false;
      void app.openFromRoute(next);
    }
  }

  // Search opens with Shift pressed twice on its own, as in JetBrains IDEs, or with Ctrl+K (⌘K on a Mac).
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  let shiftAlone = false;
  let shiftAt = 0;
  const searchable = () => live.loaded && !app.libraryOpen && !app.searchOpen;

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
      else if (expanded && sidebar && (event.target as HTMLElement).closest('#app-sidebar')) sidebar?.close();
      else if (app.libraryOpen && live.loaded && !(event.target as HTMLElement).closest('dialog')) app.libraryOpen = false;
      else if (reader.panelShown && panelCoversLesson()) reader.panelOpen = false;
      return;
    }
    if (scrollStageByKey(event)) return;
    const target = event.target as HTMLElement;
    if (app.libraryOpen || event.metaKey || event.ctrlKey || event.altKey || target.closest('input, textarea, select, [contenteditable], dialog')) return;
    if (event.key === '/') {
      event.preventDefault();
      reader.openPanel('questions');
      requestAnimationFrame(() => document.getElementById('question-input')?.focus());
    } else if (event.key === '[') step(-1);
    else if (event.key === ']') step(1);
    else if (event.key === 'r') app.toggleRoute();
    else if (event.key === 'c') (document.getElementById('continue-step') as HTMLButtonElement | null)?.click();
    else if (event.key === 's') reader.panelShown && reader.panelTab === 'source' ? (reader.panelOpen = false) : reader.openPanel('source');
    else if (event.key === 'n') reader.panelShown && reader.panelTab === 'notes' ? (reader.panelOpen = false) : reader.openPanel('notes');
    else if (event.key === 'd' && host.offer.studio !== false) studioShown() ? (app.courseOpen = false) : showStudio({ focus: true });
    else if (event.key === '?') app.helpOpen = true;
  }
</script>

<svelte:window onkeydown={onKey} onkeyup={onKeyUp} onpointerdown={() => (shiftAlone = false)} />

<div class="shell" class:withSidebar>
{#if withSidebar}<AppSidebar bind:this={sidebar} bind:expanded />{/if}
<div class="main-col" style:--panel="{reader.panelWidth}px">
<TopBar local={localTools} />

<!-- The stage scrolls on its own. -->
<div class="workspace">
<div id="stage" class="stage" bind:this={stage}>
<div class="layout" class:folded={app.folded && !app.libraryOpen} class:own-width={app.courseOpen || app.libraryOpen || learning.reviewOpen}>
  {#if app.signedOut}
    <main id="main" class="loading" role="alert">
      <h1 class="signed-out">{t('Open Throughline from its launcher')}</h1>
      <p>{t('This browser is not signed in to Throughline. Open it from the Throughline launcher, or run "throughline open" in a terminal, and this page opens signed in. This keeps other people on this computer out of your courses.')}</p>
    </main>
  {:else if app.libraryOpen && host.offer.library}
    <Library />
  {:else if live.loaded && screenRestored}
    <div class="scrim" class:visible={app.routeOpen} onclick={() => (app.routeOpen = false)} aria-hidden="true"></div>
    <!-- Studio shows the whole route in its chapter strip, and Review has its own scope picker, so the rail steps aside for those places. -->
    {#if !app.courseOpen && !learning.reviewOpen}<RouteRail />{/if}
    <main id="main">
      {#if host.slots.banner && !app.courseOpen}<host.slots.banner />{/if}
      {#if app.courseOpen}
        <StudioPage />
      {:else if learning.reviewOpen}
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
  {:else if app.openError}
    <main id="main" class="loading" role="alert">
      <p class="problem error-message">{t('This course could not be opened: {error}', { error: diagnostic(app.openError) })}</p>
      <button class="btn btn-small" onclick={() => app.retryLoad()}>{t('Try again')}</button>
    </main>
  {:else}
    <main id="main" class="loading opening-line" aria-busy="true">
      <p>{t("Opening your course…")}</p>
    </main>
  {/if}
</div>
</div>
{#if studyingNow}<SidePanel />{/if}
{#if studyingNow || localTools}
  <PanelRail studying={studyingNow} local={localTools} />
{/if}
</div>
</div>
</div>

<SelectionAsk />
<PassagePeek />
{#if host.offer.library}<SettingsDialog />{/if}
<CitationPeek />
<Help />
{#if host.offer.library}<Welcome />{/if}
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

  /* The route stays at the left edge as the reading sheet centres in the remaining space. */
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

  .layout:not(.own-width) {
    --measure: 45rem;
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
    .shell.withSidebar {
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
