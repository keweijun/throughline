<script lang="ts">
  import { courseColour } from '../lib/courseColour';
  import { ArrowUp, BookOpen, ChevronsUpDown, Menu, RotateCcw, Search, Sparkles } from 'lucide';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import { studio } from '../lib/studio.svelte';

  let { expanded, switchCourse }: { expanded: boolean; switchCourse: () => void } = $props();
  const studying = $derived(!!app.state && !app.libraryOpen);
  // Whether Codex is already busy in this course's Studio, say in a chat left running before a reload; asking does not
  // start Codex. Events keep it current from then on.
  let activityAsked = false;
  $effect(() => {
    if (studying && !activityAsked) {
      activityAsked = true;
      void studio.loadActivity();
    }
  });

  const suggested = $derived((app.state?.memory ?? []).filter((e) => e.status === 'suggested').length);

  // Studio, Learn or Review: the reading column shows one of them.
  const place = $derived(app.courseOpen ? 'studio' : app.reviewOpen ? 'review' : 'study');

  // Review is always there while studying, with no count: nothing comes due; the learner asks for a set (ADR 0014).
  const review = $derived(app.state?.review);
</script>

<header class="topbar" class:studying>
  <div class="start">
    {#if studying}
      <button id="switch-course" class="switch" style:--course-ink={courseColour(app.state?.course.title ?? '')} title={t('Switch course')} aria-expanded={expanded} aria-controls="app-sidebar" onclick={switchCourse}>
        <span>{app.state?.course.title}</span><Icon icon={ChevronsUpDown} size={16} />
      </button>
    {/if}
    {#if studying && place === 'study'}
      <button
        class="btn btn-round btn-quiet menu"
        aria-label={t("Course contents")}
        aria-expanded={app.routeOpen}
        aria-controls="route"
        onclick={() => (app.routeOpen = !app.routeOpen)}
      >
        <Icon icon={Menu} />
      </button>
    {/if}
  </div>

  {#if studying}
    <!-- The three places of one course, centred in the bar; the one you are in is always marked, so the way back is always the same. -->
    <div class="places" class:learn={place === 'study'} class:review={place === 'review'} role="group" aria-label={t("This course")}>
      <button
        id="open-course"
        class="place" aria-label={t("Studio")}
        aria-current={place === 'studio' ? 'page' : undefined}
        title={t("Codex working on this course: changes, files, sheets and mock exams (d)")}
        onclick={() => app.showStudio()}
      >
        <span class="narrow-only"><Icon icon={Sparkles} size={16} /></span><span class="wide-only">{t("Studio")}</span>{#if suggested}<span class="dot" aria-label={t("A preference to confirm")}></span>{/if}
      </button>
      <button id="open-study" class="place" aria-label={t("Learn")} aria-current={place === 'study' ? 'page' : undefined} onclick={() => ((app.courseOpen = false), (app.reviewOpen = false))}>
        <span class="narrow-only"><Icon icon={BookOpen} size={16} /></span><span class="wide-only">{t("Learn")}</span>
      </button>
      {#if review}
        <button
          id="open-review"
          class="place" aria-label={t("Review")}
          aria-current={place === 'review' ? 'page' : undefined}
          title={t("Answer questions from memory on what you have studied")}
          onclick={() => app.showReview()}
        >
          <span class="narrow-only"><Icon icon={RotateCcw} size={16} /></span><span class="wide-only">{t("Review")}</span>
        </button>
      {/if}
    </div>
  {/if}

  <div class="actions">
    {#if app.connection !== 'live' && !(app.updating && !app.updating.failed)}
      <span class="chip chip-caution" role="status">
        {app.connection === 'connecting' ? t("Connecting…") : t("Reconnecting · your work is saved")}
      </span>
    {/if}
    {#if studying && !app.studioShown && (studio.waiting.length || studio.working.length)}
      <!-- What Codex is doing in Studio, on every page; the question itself stays in Studio's transcript. -->
      <button
        aria-label={studio.waiting.length ? t("Studio needs you") : t("Studio working…")}
        class="btn btn-small studio-status"
        class:needs={studio.waiting.length > 0}
        onclick={() => app.showStudio({ thread: studio.attention })}
        title={studio.waiting.length ? t("Codex is waiting for your answer in Studio") : t("Codex is working on your course in Studio")}
      >
        <span class="live-dot" aria-hidden="true"></span>
        <span class="notice-label">{studio.waiting.length ? t("Studio needs you") : t("Studio working…")}</span>
      </button>
    {/if}
    {#if app.updating && !app.updating.failed}
      <!-- The host is expected to go away while Codex installs; this replaces the reconnecting notice. -->
      <button
        class="btn btn-small update"
        aria-label={t("Updating · {percent}%", { percent: Math.round(app.updating.progress) })}
        onclick={() => {
          app.settingsPane = 'about';
          app.settingsOpen = true;
        }}
        title={t("Codex is installing version {version}. Throughline comes back by itself.", { version: app.updating.to })}
      >
        <span class="live-dot" aria-hidden="true"></span>
        <span class="update-label">{t("Updating · {percent}%", { percent: Math.round(app.updating.progress) })}</span>
      </button>
    {:else if app.update?.available && studying}
      <!-- Noticeable but quiet: a small pill beside the places, never a banner or a toast. Settings in the sidebar carries
           a dot too, which is all the library shows, since it has no places to stand beside. -->
      <button
        class="btn btn-small update"
        onclick={() => {
          app.settingsPane = 'about';
          app.settingsOpen = true;
        }}
        title={t("Version {latest} is available. Open About to update.", { latest: app.update.latest })}
        aria-label={t("Update available")}
      >
        <Icon icon={ArrowUp} size={16} />
        <span class="wide-only update-label">{t("Update available")}</span>
      </button>
    {/if}
    {#if studying}
      <button
        id="open-search"
        class="btn btn-quiet btn-round"
        aria-label={t('Search this course')}
        aria-keyshortcuts="Control+k Meta+k"
        title={t('Search this course (Shift Shift)')}
        onclick={() => (app.searchOpen = true)}
      >
        <Icon icon={Search} />
      </button>
    {/if}
  </div>
</header>

<style>
  .topbar {
    position: relative;
    container: course-bar / inline-size;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    flex: none;
    gap: 1rem;
    height: var(--topbar);
    padding-inline: calc((var(--side-rail) - var(--control)) / 2);
    z-index: 30;
  }

  .topbar.studying {
    border-bottom: 1px solid var(--rule);
    background: var(--sheet);
  }

  .start {
    display: flex;
    align-items: center;
    min-width: 0;
  }

  .switch {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    padding: 0.5rem 1rem;
    background: none;
    border: 0;
    border-radius: var(--radius-pill);
    cursor: pointer;
    font-size: 1rem;
    font-weight: 650;
    letter-spacing: -0.02em;
  }

  .switch::before {
    content: '';
    width: 4px;
    height: 1.1rem;
    background: var(--course-ink);
    border-radius: var(--radius-pill);
    flex: none;
  }

  .switch span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .switch :global(svg) {
    flex: none;
    color: var(--pencil);
  }

  .menu {
    display: none;
  }

  /* Keep the places centred in the course, even when a panel opens or a notice arrives. */
  .places {
    display: grid;
    grid-auto-flow: column;
    position: relative;
    isolation: isolate;
    --place-width: 6rem;
    --gap: 0.25rem;
    grid-auto-columns: var(--place-width);
    gap: var(--gap);
  }

  /* One tint follows the learner. Labels and the position of the group never move. */
  .places::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 0;
    z-index: -1;
    width: var(--place-width);
    border-radius: var(--radius-pill);
    background: var(--accent-wash);
    transition: transform var(--move) var(--ease-in-out);
  }

  .places.learn::before {
    transform: translateX(calc(100% + var(--gap)));
  }

  .places.review::before {
    transform: translateX(calc(200% + 2 * var(--gap)));
  }

  .place {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.45rem;
    min-height: 2.4rem;
    padding: 0.35rem 0.65rem;
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--pencil);
    font-size: var(--step-0);
    font-weight: 550;
    cursor: pointer;
  }

  .place:not([aria-current]):hover {
    background: var(--ground);
    color: var(--ink);
  }

  .switch:hover {
    background: var(--accent-wash);
    color: var(--accent);
  }

  .place[aria-current] {
    color: var(--accent);
    font-weight: 700;
  }

  .dot {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: var(--radius-pill);
    background: var(--marker);
  }

  .actions {
    position: relative;
    grid-column: 3;
    justify-self: end;
    max-width: 100%;
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  #open-search {
    color: var(--ink-soft);
  }

  .update {
    animation: enter-fade var(--settle) var(--ease-out);
    gap: 0.3rem;
    border-color: transparent;
    background: var(--accent-wash);
    color: var(--accent);
    font-weight: 600;
  }

  /* In a course the bar also carries the three places in its middle; below a wide window the pill keeps only its arrow,
     so it never runs into them (its title and name still say what it is). */
  @container course-bar (max-width: 76rem) {
    .topbar.studying .actions > [role='status'] {
      overflow: hidden;
      white-space: normal;
      font-size: var(--step--2);
    }

    .topbar.studying :is(.update, .studio-status) {
      width: var(--control-small);
      padding: 0;
    }

    .topbar.studying .update-label,
    .topbar.studying .notice-label {
      display: none;
    }
  }

  .update:hover {
    background: var(--accent);
    color: var(--on-accent);
  }

  .studio-status {
    animation: enter-fade var(--settle) var(--ease-out);
    gap: 0.4rem;
    border-color: var(--rule);
    background: var(--raised);
    color: var(--ink-soft);
  }

  .studio-status.needs {
    border-color: var(--caution);
    background: var(--caution-wash);
    color: var(--caution);
    font-weight: 600;
  }

  .needs .live-dot {
    background: currentColor;
    animation: none;
  }

  .narrow-only {
    display: none;
  }

  @media (max-width: 56rem) {
    .menu,
    .narrow-only {
      display: inline-flex;
    }

    .wide-only {
      display: none;
    }

    .topbar {
      grid-template-columns: minmax(0, 1fr) auto auto;
      padding-inline: 0.25rem;
      gap: 0.25rem;
    }

    .topbar.studying .actions > [role='status'] {
      max-width: 4rem;
      line-height: 1.1;
      overflow-wrap: anywhere;
    }

    .places {
      --place-width: var(--control);
    }

    .place {
      min-height: var(--control);
      padding: 0;
    }

    .dot {
      position: absolute;
      margin: -1.45rem 0 0 1.45rem;
    }
  }

  /* On a phone the three places tighten, so nothing scrolls sideways. */
  @media (max-width: 30rem) {
    .switch {
      padding-inline: 0.25rem;
      gap: 0.2rem;
    }

    .places {
      --gap: 0px;
    }
  }

  /* Connecting and reconnecting come and go with the host; they fade rather than blink. */
  .actions > [role='status'] {
    animation: enter-fade var(--settle) var(--ease-out);
  }
</style>
