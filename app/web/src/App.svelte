<script lang="ts">
  import { t, locale, diagnostic } from './lib/i18n.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import { course as app, courseLanguage } from './lib/course.svelte';
  import { live } from './lib/live.svelte';
  import { scrollStageByKey } from './lib/stage';
  import TopBar from './components/TopBar.svelte';
  import RouteRail from './components/RouteRail.svelte';
  import ConceptPage from './components/ConceptPage.svelte';
  import ChapterPage from './components/ChapterPage.svelte';
  import StudioPage from './components/StudioPage.svelte';
  import ContextMenu from './components/ContextMenu.svelte';
  import { drafts } from './lib/drafts.svelte';
  import { seen } from './lib/seen.svelte';
  import { connectReader, showStudio, studioShown } from './lib/places.svelte';
  import AppSidebar from './components/AppSidebar.svelte';
  import ErrorToast from './components/ErrorToast.svelte';
  import SidePanel from './components/SidePanel.svelte';
  import PanelRail from './components/PanelRail.svelte';
  import CitationPeek from './components/CitationPeek.svelte';
  import { reader } from './lib/reader.svelte';
  import { panelCoversLesson } from './lib/media';

  import { host } from './lib/host.svelte';

  // Today's shell (web/src/App.svelte): the app sidebar, the top bar, the route rail and the reading column, with the
  // section in view, a chapter page, or the course's Studio place. The page opens the course with one GET /live and
  // then follows its event stream (lib/live).
  // A host names the course it opens (`course`); locally the address does.
  // `sidebar` false when the host draws the app sidebar itself, beside its own pages and the course alike.
  let { course: key, sidebar: withSidebar = true }: { course?: string; sidebar?: boolean } = $props();
  onMount(() => {
    reader.onError = (message) => (app.error = message);
    connectReader();
    seen.load();
    void app.open(key);
    return () => live.close();
  });
  // The place on screen, for a host that records where the learner is.
  $effect(() => {
    if (live.loaded) host.events.screen?.(place);
  });
  // Drafts are kept per course.
  $effect(() => {
    drafts.open(live.key);
  });

  // Going to Studio and back returns Learn to where the learner was on it: the stage is one scroller for every place.
  const place = $derived(app.courseOpen ? 'studio' : `learn:${app.viewingChapter ?? app.viewing ?? app.currentId}`);
  let scrolled = { place: '', top: 0 };
  let left: { place: string; top: number } | null = null;
  let shown = '';
  $effect(() => {
    if (!stage) return;
    const node = stage;
    const keep = () => (scrolled = { place: untrack(() => place), top: node.scrollTop });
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
    if (!host.keepsLanguage) locale.language = courseLanguage();
  });
  $effect(() => {
    document.documentElement.lang = locale.language;
  });
  const pageTitle = $derived(live.loaded && app.title ? `${app.title} · ${t('Throughline')}` : t('Throughline'));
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
    const docked = live.loaded && reader.panelShown && !panelCoversLesson();
    app.stageNarrow = room - (docked ? reader.panelWidth : 0) < 68.5 * rem;
  });


  function step(offset: number) {
    const next = app.route[app.routeIndex(app.viewingId) + offset];
    if (next) void app.openFromRoute(next);
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (app.routeOpen) app.routeOpen = false;
      else if (reader.panelShown && panelCoversLesson()) reader.panelOpen = false;
      else if (expanded && sidebar && (event.target as HTMLElement).closest('#app-sidebar')) sidebar?.close();
      return;
    }
    if (scrollStageByKey(event)) return;
    const target = event.target as HTMLElement;
    if (event.metaKey || event.ctrlKey || event.altKey || target.closest('input, textarea, select, [contenteditable], dialog')) return;
    if (event.key === '[') step(-1);
    else if (event.key === ']') step(1);
    else if (event.key === 'r') app.toggleRoute();
    else if (event.key === 'c') (document.getElementById('continue-step') as HTMLButtonElement | null)?.click();
    else if (event.key === 's') reader.panelShown && reader.panelTab === 'source' ? (reader.panelOpen = false) : reader.openPanel('source');
    else if (event.key === 'd' && host.offer.studio !== false) studioShown() ? (app.courseOpen = false) : showStudio({ focus: true });
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="shell">
{#if withSidebar}<AppSidebar bind:this={sidebar} bind:expanded />{/if}
<div class="main-col" style:--topbar={live.loaded ? undefined : '0px'} style:--panel="{reader.panelWidth}px">
<TopBar />

<!-- The stage scrolls on its own. -->
<div class="workspace">
<div id="stage" class="stage" bind:this={stage}>
<div class="layout" class:folded={app.folded} class:own-width={app.courseOpen}>
  {#if live.loaded}
    <div class="scrim" class:visible={app.routeOpen} onclick={() => (app.routeOpen = false)} aria-hidden="true"></div>
    <!-- Studio shows the whole route in its chapter strip, so the rail steps aside for it. -->
    {#if !app.courseOpen}<RouteRail />{/if}
    <main id="main">
      {#if host.slots.banner && !app.courseOpen}<host.slots.banner />{/if}
      {#if app.courseOpen}
        <StudioPage />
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
      <button class="btn btn-small" onclick={() => location.reload()}>{t('Try again')}</button>
    </main>
  {:else}
    <main id="main" class="loading opening-line" aria-busy="true">
      <p>{t("Opening your course…")}</p>
    </main>
  {/if}
</div>
</div>
{#if live.loaded}
  <SidePanel />
  <PanelRail />
{/if}
</div>
</div>
</div>

<ErrorToast />
<CitationPeek />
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
