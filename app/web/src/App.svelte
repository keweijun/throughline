<script lang="ts">
  import { t, locale, diagnostic } from './lib/i18n.svelte';
  import { onMount, tick } from 'svelte';
  import { course as app, courseLanguage } from './lib/course.svelte';
  import { live } from './lib/live.svelte';
  import { scrollStageByKey } from './lib/stage';
  import TopBar from './components/TopBar.svelte';
  import RouteRail from './components/RouteRail.svelte';
  import ConceptPage from './components/ConceptPage.svelte';
  import AppSidebar from './components/AppSidebar.svelte';
  import ErrorToast from './components/ErrorToast.svelte';
  import { host } from './lib/host.svelte';

  // Today's shell (web/src/App.svelte): the app sidebar, the top bar, the route rail and the reading column, with the
  // section in view. The page opens the course with one GET /live and then follows its event stream (lib/live).
  // A host names the course it opens (`course`); locally the address does.
  // `sidebar` false when the host draws the app sidebar itself, beside its own pages and the course alike.
  let { course: key, sidebar: withSidebar = true }: { course?: string; sidebar?: boolean } = $props();
  onMount(() => {
    void app.open(key);
    return () => live.close();
  });
  // The place on screen, for a host that records where the learner is.
  $effect(() => {
    if (live.loaded && app.viewingId) host.events.screen?.('learn:' + app.viewingId);
  });

  // Measurement hooks: ready once the first load is drawn, and the position the copy holds.
  $effect(() => {
    if (!live.loaded) return;
    void tick().then(() => requestAnimationFrame(() => (document.body.dataset.ready = '1')));
  });
  $effect(() => {
    document.body.dataset.position = app.currentId ?? '';
  });

  $effect(() => {
    locale.language = courseLanguage();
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
    app.stageNarrow = room < 68.5 * rem;
  });

  function step(offset: number) {
    const next = app.route[app.routeIndex(app.viewingId) + offset];
    if (next) void app.openFromRoute(next);
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      if (app.routeOpen) app.routeOpen = false;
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
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="shell">
{#if withSidebar}<AppSidebar bind:this={sidebar} bind:expanded />{/if}
<div class="main-col" style:--topbar={live.loaded ? undefined : '0px'}>
<TopBar />

<!-- The stage scrolls on its own. -->
<div class="workspace">
<div id="stage" class="stage" bind:this={stage}>
<div class="layout" class:folded={app.folded}>
  {#if live.loaded}
    <div class="scrim" class:visible={app.routeOpen} onclick={() => (app.routeOpen = false)} aria-hidden="true"></div>
    <RouteRail />
    <main id="main">
      {#if host.slots.banner}<host.slots.banner />{/if}
      {#key app.viewingId}
        <ConceptPage conceptId={app.viewingId} />
      {/key}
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
</div>
</div>
</div>

<ErrorToast />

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


  main {
    min-width: 0;
  }

  .layout main {
    padding: 1.35rem clamp(0.75rem, 2vw, 2rem) 4rem;
  }

  .layout main > :global(.page) {
    max-width: calc(var(--measure) + 8rem);
    margin-inline: auto;
    padding: 2.5rem clamp(2.5rem, 4vw, 4rem) 5rem;
    background: var(--sheet);
    border-radius: var(--radius-l);
    box-shadow: 0 0 0 1px var(--shadow-near), var(--shadow);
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

    .layout main {
      padding: 0;
    }

    .layout main > :global(.page) {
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
