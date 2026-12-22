<script lang="ts">
  import Icon from './Icon.svelte';
  import { ChevronLeft, ChevronRight, Star } from 'lucide';
  import { duration, fold } from '../lib/motion';
  import { t, diagnostic } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { exerciseSolved, learning } from '../lib/learning.svelte';
  import FoldedRoute from './FoldedRoute.svelte';
  import { contextMenu } from '../lib/menu.svelte';
  import { chapterMenu, sectionMenu } from '../lib/menus';

  // Today's route rail over the live copy: chapters and their sections in route order, the position marked; a chapter's
  // name opens its page. Exercise counts, saved questions, bookmarks and prepared lessons come with their lanes.
  const route = $derived(app.route);
  const currentIndex = $derived(app.routeIndex(app.currentId));
  const saved = $derived.by(() => {
    const counts = new Map<string, number>();
    for (const item of learning.deferredExplanations) {
      if (item.status === 'pending' && item.target_section_id) counts.set(item.target_section_id, (counts.get(item.target_section_id) ?? 0) + 1);
    }
    return counts;
  });
  const prepared = $derived(
    new Set(learning.preparation.filter((j) => j.status === 'ready').map((j) => j.section_id)),
  );
  const exercises = $derived.by(() => {
    const counts = new Map<string, { solved: number; total: number }>();
    for (const id of route) {
      const list = learning.sectionExercises(id).filter((e) => e.status !== 'skipped');
      if (!list.length) continue;
      counts.set(id, { solved: list.filter(exerciseSolved).length, total: list.length });
    }
    return counts;
  });

  // The arrival animation plays only when the learner moves on, not on every page load.
  let previous: string | null = null;
  let arriving = $state<string | null>(null);
  $effect(() => {
    const id = app.currentId;
    if (previous && id && id !== previous) {
      arriving = id;
      setTimeout(() => arriving === id && (arriving = null), duration('settle') + duration('quick'));
    }
    previous = id;
  });

  function stateOf(id: string, index: number) {
    if (id === app.currentId) return 'current';
    if (index < currentIndex || app.hasLesson(id)) return 'visited';
    return 'upcoming';
  }

  const label = { current: 'Current section', visited: 'Visited', upcoming: 'Not started' };

  const chapters = $derived(app.chapters);
  const currentChapter = $derived(app.chapterOf(app.currentId)?.id);

  const studied = (ids: string[]) => ids.filter((id) => app.studied(id)).length;
  // The course's bar fills as sections are studied to the end, so starting the last section does not read as finishing.
  const studiedAll = $derived(studied(route));
  // Folding needs room to unfold into; without it the route stays folded and opens on hover.
  const foldable = $derived(!app.stageNarrow && !app.phone);

  // Folding leaves the pointer where the full route was; the drawer stays shut until the pointer has left the rail,
  // so folding does not look like it reopened at once.
  let nav = $state<HTMLElement>();
  let resting = $state(false);
  let wasFolded = app.folded;
  $effect(() => {
    if (app.folded && !wasFolded && nav?.matches(':hover')) resting = true;
    wasFolded = app.folded;
  });
  $effect(() => {
    if (!resting) return;
    const away = (event: PointerEvent) => {
      if (!nav?.contains(event.target as Node)) resting = false;
    };
    window.addEventListener('pointermove', away);
    return () => window.removeEventListener('pointermove', away);
  });

  // The full route turns into the hidden drawer the moment the route folds, without the delayed fade that keeps the
  // drawer from flickering on hover; that fade would show it for a moment. Set before the update, so both apply at once.
  let entering = $state(false);
  let foldedBefore = app.folded;
  $effect.pre(() => {
    const folded = app.folded;
    if (folded && !foldedBefore) {
      entering = true;
      requestAnimationFrame(() => requestAnimationFrame(() => (entering = false)));
    }
    foldedBefore = folded;
  });

  // The route keeps what the learner is looking at in view: when it opens, folds or unfolds, and whenever they move
  // or look elsewhere. Folded, the drawer scrolls instead of the rail, and is checked again each time it opens, since
  // the learner may have scrolled it away. Opening and closing chapters slides the trays, so look again once they settle.
  let full = $state<HTMLElement>();
  function reveal() {
    requestAnimationFrame(() => {
      const box = app.folded ? full : nav;
      if (!box) return;
      // What is open on the page, else the current section, else the chapter being studied. Positions come from the
      // screen, since each row is positioned and offsetTop would count from the row instead of the scrolling box.
      const item =
        box.querySelector<HTMLElement>('[aria-current="page"]') ??
        box.querySelector<HTMLElement>('.current .entry') ??
        box.querySelector<HTMLElement>('.chapter.here .chapter-name');
      if (!item) return;
      const top = item.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
      if (top < box.scrollTop || top + item.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top - box.clientHeight / 3;
    });
  }
  $effect(() => {
    void [app.viewingId, app.viewingChapter, app.pageOpen, app.currentId, app.folded, app.routeOpen, nav, full];
    reveal();
    const settled = setTimeout(reveal, duration('move'));
    return () => clearTimeout(settled);
  });
</script>

{#snippet section(id: string)}
  {@const index = app.routeIndex(id)}
  {@const concept = app.section(id)}
  {@const status = stateOf(id, index)}
  {@const count = exercises.get(id)}
  {@const waiting = saved.get(id)}
  {@const unstudied = app.notStudied(id)}
  {@const step = status === 'current' ? app.stepProgress(id) : null}
  {@const viewing = id === app.viewingId && !app.viewingChapter && !app.pageOpen}
  <li class={status} class:passed={index < currentIndex} class:arriving={id === arriving}>
    <span class="node" aria-hidden="true"><span class="route-dot {status}" class:viewing class:unstudied></span></span>
    <button class="entry" class:viewing aria-current={viewing ? 'page' : undefined} data-section-id={id} data-has-lesson={app.hasLesson(id) ? 1 : 0} onclick={() => app.openFromRoute(id)} use:contextMenu={() => sectionMenu(id)}>
      <span class="name">{concept?.title ?? id}{#if learning.bookmark(id)}<span class="star" aria-hidden="true" title={t("Bookmarked")}> <Icon icon={Star} size={12} /></span><span class="visually-hidden">, {t("Bookmarked")}</span>{/if}</span>
      {#if status === 'current' || count || waiting || unstudied || prepared.has(id)}
        <span class="meta">
          {#if status === 'current'}<span>{t("You are here")}</span>{/if}
          {#if step}<span>{t("Step {number} of {total}", step)}</span>{/if}
          {#if unstudied}<span class="unstudied">{t("Not studied")}</span>{/if}
          {#if count}<span>{t("{solved}/{total} exercises solved", { solved: count.solved, total: count.total })}</span>{/if}
          {#if waiting}<span class="saved">{waiting === 1 ? t("1 saved question") : t("{count} saved questions", { count: waiting })}</span>{/if}
          {#if prepared.has(id) && status !== 'current'}<span>{t("Lesson ready")}</span>{/if}
        </span>
      {/if}
      <span class="visually-hidden">{diagnostic(label[status])}</span>
    </button>
  </li>
{/snippet}

<nav id="route" class="rail" class:open={app.routeOpen} class:folded={app.folded} class:resting class:entering aria-label={t("Course route")} onpointerenter={() => app.folded && reveal()} bind:this={nav}>
  {#if app.folded}<FoldedRoute />{/if}
  <div class="full" bind:this={full}>
    <div class="head">
      <h2>{t('Course route')}</h2>
      {#if foldable}
        <button
          class="fold btn btn-round btn-mini btn-quiet"
          aria-label={app.folded ? t('Unfold the route') : t('Fold the route')}
          title={app.folded ? t('Unfold the route') : t('Fold the route')}
          onclick={() => app.toggleRoute()}
        >
          <Icon icon={app.folded ? ChevronRight : ChevronLeft} size={16} />
        </button>
      {/if}
    </div>
    {#if route.length && currentIndex >= 0}
      <div class="progress" title={t("{studied} of {total} sections studied", { studied: studiedAll, total: route.length })}>
        <span>{t('Section {number} of {total}', { number: currentIndex + 1, total: route.length })}</span>
        <span class="track" aria-hidden="true"><span style:width="{(studiedAll / route.length) * 100}%"></span></span>
      </div>
    {/if}
    {#if chapters.length}
      <ol class="chapters">
        {#each chapters as chapter, number (chapter.id)}
          {@const open = app.chapterOpen(chapter.id)}
          {@const total = chapter.section_ids.length}
          {@const done = studied(chapter.section_ids)}
          <li class="chapter" class:here={chapter.id === currentChapter} data-chapter-id={chapter.id}>
            <div class="chapter-head">
              <!-- The chapter's badge is the folded route's badge; here it also opens and closes the chapter. -->
              <button
                class="route-badge"
                class:open={open && total > 0}
                class:here={chapter.id === currentChapter}
                class:unbuilt={!total}
                class:done={total > 0 && done === total}
                style:--progress="{total ? (done / total) * 360 : 0}deg"
                aria-expanded={total ? open : undefined}
                aria-controls={total ? `chapter-${chapter.id}` : undefined}
                aria-label={open ? t("Collapse chapter") : t("Expand chapter")}
                title={app.chapterName(chapter, number)}
                disabled={!total}
                onclick={() => app.toggleChapter(chapter.id)}
              ><span aria-hidden="true">{number + 1}</span></button>
              <button
                class="entry chapter-name"
                class:viewing={app.viewingChapter === chapter.id && !app.pageOpen}
                aria-current={app.viewingChapter === chapter.id && !app.pageOpen ? 'page' : undefined}
                onclick={() => app.viewChapter(chapter.id)}
                use:contextMenu={() => chapterMenu(chapter, number)}
              >
                <!-- The badge beside it shows the number; only a screen reader needs it said here. -->
                <span class="name">{#if !app.wholeCourse}<span class="visually-hidden">{t("Chapter {number}", { number: number + 1 })} · </span>{/if}{app.wholeCourse ? app.chapterName(chapter, number) : chapter.title}</span>
                <span class="meta">
                  {#if total}
                    <span>{t("{studied}/{total} sections studied", { studied: done, total })}</span>
                  {:else if ['queued', 'building'].includes(app.buildOf(chapter.id)?.status ?? '')}
                    <span class="building"><span class="live-dot" aria-hidden="true"></span>{t("Building…")}</span>
                  {:else}
                    <span>{t("Not built yet")}</span>
                  {/if}
                </span>
              </button>
            </div>
            {#if open && total}
              <ol class="tray" id="chapter-{chapter.id}" transition:fold>
                {#each chapter.section_ids as id (id)}
                  {@render section(id)}
                {/each}
              </ol>
            {/if}
          </li>
        {/each}
      </ol>
    {:else}
      <ol class="tray">
        {#each route as id (id)}
          {@render section(id)}
        {/each}
      </ol>
    {/if}
  </div>
</nav>

<style>
  .rail {
    --gutter: 1.75rem;
    --capsule: 2.625rem;
    --marker-ground: var(--sheet);
    --top: 1.7rem;
    position: sticky;
    top: 0;
    height: calc(100dvh - var(--topbar));
    overflow-x: hidden;
    overflow-y: auto;
    padding: var(--top) 1.1rem 2rem;
    background: var(--sheet);
    border-right: 1px solid var(--rule);
  }

  /* Unfolding brings the labels back in rather than snapping them. */
  .rail:not(.folded) .full {
    /* Keep the text at its final measure while the grid makes room for the route. */
    min-width: min(calc(var(--rail) - 2.2rem - 1px), 100vw - 4rem);
    animation: enter-fade var(--settle) var(--ease-out);
  }

  /* The heading and its fold button stay at the top while the route scrolls under them. */
  .head {
    position: sticky;
    top: calc(-1 * var(--top));
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: calc(-1 * var(--top)) 0 0.75rem;
    padding: var(--top) 0 0.4rem 0.45rem;
    background: var(--marker-ground);
  }

  h2 {
    margin: 0;
    font-family: var(--serif);
    font-size: var(--step-1);
    font-weight: 600;
    color: var(--ink);
  }

  .progress {
    display: grid;
    gap: 0.35rem;
    margin: -0.35rem 0.45rem 1.5rem;
    font-size: var(--step--1);
    color: var(--pencil);
    font-variant-numeric: tabular-nums;
  }

  .track {
    height: 5px;
    border-radius: 2px;
    background: var(--rule);
    overflow: hidden;
  }

  .track span {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width var(--move) var(--ease-out);
  }

  .fold:hover {
    background: var(--accent-wash);
    color: var(--accent);
  }

  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .tray > li {
    position: relative;
    display: grid;
    grid-template-columns: var(--gutter) minmax(0, 1fr);
    align-items: start;
    padding-bottom: 0.25rem;
  }

  .tray {
    position: relative;
    isolation: isolate;
    margin-top: 0.3rem;
  }

  /* An open chapter is one capsule along the spine, its badge at the top and its sections below, as in the folded
     route. A route without chapters keeps the capsule around its sections alone. The capsule follows the tray, so it
     stays while the tray folds away. */
  .chapter {
    position: relative;
    isolation: isolate;
  }

  .chapter:has(> .tray)::before {
    content: '';
    position: absolute;
    z-index: -1;
    top: 0.15rem;
    bottom: 0.1rem;
    left: 0.1rem;
    width: calc(var(--gutter) - 0.2rem);
    border-radius: var(--radius-pill);
    background: var(--route-tray);
    animation: tray-in var(--settle) var(--ease-out);
  }

  .full > .tray::before {
    content: '';
    position: absolute;
    z-index: -1;
    top: 0.1rem;
    bottom: 0.1rem;
    left: 0.15rem;
    width: calc(var(--gutter) - 0.3rem);
    border-radius: var(--radius-pill);
    background: var(--route-tray);
    animation: tray-in var(--settle) var(--ease-out);
  }

  @keyframes tray-in {
    from {
      opacity: 0;
    }
  }

  /* Connector from this dot to the next; both share the gutter centre, so they always line up. */
  .tray > li:not(:last-child)::before {
    content: '';
    position: absolute;
    left: calc(var(--gutter) / 2 - 1px);
    top: 1rem;
    bottom: -1rem;
    width: 2px;
    background: linear-gradient(var(--accent), var(--accent)) top / 100% var(--fill, 0%) no-repeat, var(--rule-strong);
    transition: background-size var(--move) var(--ease-in-out);
  }

  .tray > li.passed::before {
    --fill: 100%;
  }

  .node {
    position: relative;
    z-index: 1;
    display: grid;
    place-items: center;
    height: 2rem;
  }

  .tray > li:hover .route-dot {
    transform: scale(1.25);
  }

  .arriving .route-dot {
    animation: arrive var(--settle) var(--quick) var(--ease-out) backwards;
  }

  @keyframes arrive {
    from {
      scale: 0.4;
      box-shadow: 0 0 0 0 var(--marker-wash);
    }
  }

  .entry {
    display: grid;
    gap: 0.22rem;
    min-width: 0;
    padding: 0.4rem 0.55rem;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    text-align: left;
    cursor: pointer;
    color: var(--ink-soft);
    transition:
      background-color var(--quick) var(--ease-out),
      color var(--quick) var(--ease-out);
  }

  .entry:hover {
    background: color-mix(in srgb, var(--accent-wash) 60%, transparent);
    color: var(--ink);
  }

  .entry.viewing {
    background: var(--accent-wash);
    color: var(--ink);
  }

  /* Sections sit a step below their chapter's name, as items under a heading. */
  .name {
    font-size: 0.875rem;
    line-height: 1.35;
  }

  .current .name {
    font-weight: 600;
    color: var(--accent);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.6rem;
    font-size: var(--step--2);
    color: var(--pencil);
  }

  .meta .saved {
    color: var(--accent);
  }

  .meta .unstudied {
    color: var(--caution);
  }

  .meta .building {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    color: var(--accent);
  }

  .chapter + .chapter {
    margin-top: 0.6rem;
  }

  .chapter-head {
    display: grid;
    grid-template-columns: var(--gutter) minmax(0, 1fr);
    align-items: start;
  }

  .chapter-head .route-badge {
    justify-self: center;
    margin-top: 0.4rem;
  }

  .chapter-name .name {
    font-size: var(--step-0);
    font-weight: 600;
    color: var(--ink-soft);
  }

  .chapter.here .chapter-name .name {
    color: var(--ink);
  }

  .star {
    color: var(--mine);
  }

  /* Folded, the route is FoldedRoute's capsule centred in the column. Pointing at the capsule opens the full route as a
     card a little to its right, as tall as the route needs and centred as the capsule is, which slides in, and waits a
     moment before closing so brushing past its edge or crossing the gap to it does not flicker. */
  .rail.folded {
    z-index: 20;
    display: flex;
    width: var(--rail-folded);
    background: transparent;
    border: none;
    overflow: visible;
    padding: 0;
    pointer-events: none;
  }

  /* Hidden, the card takes no pointer; while it fades out it still does, so the pointer can reach it across the gap. */
  .rail.folded .full {
    --top: 1.25rem;
    position: absolute;
    top: 0;
    bottom: 0;
    left: calc(50% + var(--capsule) / 2 + 0.5rem);
    width: var(--rail);
    height: fit-content;
    max-height: calc(100% - 2rem);
    margin-block: auto;
    overflow-y: auto;
    padding: var(--top) 0.75rem 1.25rem;
    background: var(--sheet);
    border: 1px solid var(--rule);
    border-radius: var(--radius-l);
    box-shadow: var(--shadow);
    pointer-events: auto;
    opacity: 0;
    visibility: hidden;
    transform: translateX(-0.6rem);
    transition:
      opacity var(--quick) var(--ease-out) var(--quick),
      transform var(--quick) var(--ease-out) var(--quick),
      visibility 0s linear calc(var(--quick) + var(--quick));
  }

  .rail.folded.entering .full {
    transition: none;
  }

  /* The drawer carries the unfold button, so it also opens when the keyboard moves into the route. */
  .rail.folded:not(.resting):has(:global(.mini:hover), .full:hover, :global(:focus-visible)) .full {
    opacity: 1;
    visibility: visible;
    transform: none;
    pointer-events: auto;
    transition:
      opacity var(--quick) var(--ease-out),
      transform var(--settle) var(--ease-out),
      visibility 0s;
  }

  @media (prefers-reduced-motion: reduce) {
    .rail .full,
    .rail.folded .full,
    .full > .tray::before,
    .chapter::before,
    .track span,
    .arriving .route-dot {
      animation: none;
      transition: none;
    }
  }

  @media (max-width: 56rem) {
    .rail {
      position: fixed;
      top: var(--topbar);
      bottom: 0;
      left: 0;
      z-index: 35;
      width: min(20rem, 86vw);
      --top: 1.5rem;
      box-shadow: var(--shadow);
      transform: translateX(-102%);
      visibility: hidden;
      transition:
        transform var(--move) var(--ease-in-out),
        visibility 0s linear var(--move);
    }

    .rail.open {
      transform: none;
      visibility: visible;
      transition:
        transform var(--move) var(--ease-in-out),
        visibility 0s;
    }
  }
</style>
