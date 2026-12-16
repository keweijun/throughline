<script lang="ts">
  import { ChevronsUpDown } from 'lucide';
  import { relay } from '../lib/design';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import { studio } from '../lib/studio.svelte';

  let { toggleSidebar }: { toggleSidebar: () => void } = $props();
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

<!-- No bar: the course's places and any notice float over the page, which scrolls under them. The ways around the app
     are in the sidebar on the left; what accompanies the reading is in the rail on the right. -->
<header class="topbar" class:studying class:beside-panel={studying && app.panelShown}>
  <div class="start">
  {#if studying}
  {#if relay}
    <button class="switch" title={t('Switch course')} onclick={toggleSidebar}>
      <span>{app.state?.course.title}</span><Icon icon={ChevronsUpDown} size={16} />
    </button>
  {/if}
  <button
    class="btn btn-quiet menu"
    aria-label={t("Course contents")}
    aria-expanded={app.routeOpen}
    aria-controls="route"
    onclick={() => (app.routeOpen = !app.routeOpen)}
  >
    <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
  </button>
  {/if}

  </div>

  {#if studying}
    <!-- The three places of one course, centred in the bar; the one you are in is always marked, so the way back is always the same. -->
    <div class="places" data-place={place} role="group" aria-label={t("This course")}>
      <button
        id="open-course"
        class="place" aria-label={t("Studio")}
        aria-current={place === 'studio' ? 'page' : undefined}
        title={t("Codex working on this course: changes, files, sheets and mock exams (d)")}
        onclick={() => app.showStudio()}
      >
        <svg class="narrow-only" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M10 2.5l1.7 4.6 4.8 1.4-4.8 1.4L10 14.5l-1.7-4.6-4.8-1.4 4.8-1.4zM15.5 13l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg><span class="wide-only">{t("Studio")}</span>{#if suggested}<span class="dot" aria-label={t("A preference to confirm")}></span>{/if}
      </button>
      <button id="open-study" class="place" aria-label={t("Learn")} aria-current={place === 'study' ? 'page' : undefined} onclick={() => ((app.courseOpen = false), (app.reviewOpen = false))}>
        <svg class="narrow-only" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M3 4.5c2.5-1 5-1 7 .5v11c-2-1.5-4.5-1.5-7-.5zM17 4.5c-2.5-1-5-1-7 .5v11c2-1.5 4.5-1.5 7-.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg><span class="wide-only">{t("Learn")}</span>
      </button>
      {#if review}
        <button
          id="open-review"
          class="place" aria-label={t("Review")}
          aria-current={place === 'review' ? 'page' : undefined}
          title={t("Answer questions from memory on what you have studied")}
          onclick={() => app.showReview()}
        >
          <svg class="narrow-only" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true"><path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9M14.5 3v3.4h-3.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg><span class="wide-only">{t("Review")}</span>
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
        class="btn btn-small studio-status"
        class:needs={studio.waiting.length > 0}
        onclick={() => app.showStudio({ thread: studio.attention })}
        title={studio.waiting.length ? t("Codex is waiting for your answer in Studio") : t("Codex is working on your course in Studio")}
      >
        <span class="pulse" aria-hidden="true"></span>
        <span class="notice-label">{studio.waiting.length ? t("Studio needs you") : t("Studio working…")}</span>
      </button>
    {/if}
    {#if app.updating && !app.updating.failed}
      <!-- The host is expected to go away while Codex installs; this replaces the reconnecting notice. -->
      <button
        class="btn btn-small update"
        onclick={() => {
          app.settingsPane = 'about';
          app.settingsOpen = true;
        }}
        title={t("Codex is installing version {version}. Throughline comes back by itself.", { version: app.updating.to })}
      >
        <span class="pulse" aria-hidden="true"></span>
        <span>{t("Updating · {percent}%", { percent: Math.round(app.updating.progress) })}</span>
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
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M12 19V6M6.5 11.5 12 6l5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
        <span class="wide-only update-label">{t("Update available")}</span>
      </button>
    {/if}
  </div>
</header>

<style>
  .topbar {
    position: absolute;
    top: 0;
    left: 0;
    right: var(--side-rail, 0px);
    z-index: 40;
    /* Three columns of equal sides, so the course's places sit in the middle whatever the sides hold. */
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 1.25rem;
    height: 3.5rem;
    padding: 0 clamp(0.75rem, 2vw, 1.5rem);
    pointer-events: none;
    transition: right var(--move) var(--ease-in-out);
  }

  /* The places belong to the reading area: with the side panel open, docked or over the page, they centre on what is
     left of it and move aside as the panel slides in, rather than standing over the panel. */
  .topbar.beside-panel {
    right: calc(var(--side-rail, 0px) + min(var(--panel), 100vw - var(--side-rail, 0px)));
  }

  @media (prefers-reduced-motion: reduce) {
    .topbar {
      transition: none;
    }
  }

  .topbar .places,
  .topbar .menu,
  .actions > :global(*) {
    pointer-events: auto;
  }

  /* Around the places, the page softens and blurs away, so the pill sits on clear ground rather than in the text. */
  .topbar.studying::before {
    content: '';
    position: absolute;
    top: -1rem;
    left: 50%;
    width: 36rem;
    max-width: 100%;
    height: 5.75rem;
    translate: -50% 0;
    background: color-mix(in srgb, var(--ground) 72%, transparent);
    backdrop-filter: blur(6px);
    mask-image: radial-gradient(closest-side, #000 45%, transparent);
  }

  .start {
    grid-column: 1;
    display: flex;
    align-items: center;
    min-width: 0;
  }

  .menu {
    display: none;
  }

  /* The places float: a raised pill casting a shadow over whatever passes under it. */
  .places {
    grid-column: 2;
    display: flex;
    gap: 2px;
    padding: 4px;
    border: 1px solid color-mix(in srgb, var(--rule) 75%, transparent);
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--raised) 94%, transparent);
    backdrop-filter: blur(12px);
    box-shadow:
      0 1px 2px var(--shadow-near),
      0 6px 16px var(--shadow-far),
      0 14px 36px var(--shadow-far);
  }

  .place {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2rem;
    padding: 0.25rem 0.9rem;
    border: 0;
    border-radius: var(--radius-pill);
    background: transparent;
    color: var(--accent);
    font: inherit;
    font-size: var(--step-0);
    font-weight: 500;
    line-height: 1.2;
    cursor: pointer;
    transition:
      color var(--quick) ease,
      background-color var(--quick) ease,
      box-shadow var(--quick) ease;
  }

  .place:hover {
    background: var(--accent-wash);
  }

  .place[aria-current='page'] {
    background: var(--accent);
    color: var(--on-accent);
    font-weight: 600;
  }

  .dot {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: var(--radius-pill);
    background: var(--marker);
  }

  /* Notices sit just after the places, on the halo, so they never reach the side panel's heading. Above the halo. */
  .actions {
    position: relative;
    grid-column: 3;
    justify-self: start;
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  .update {
    animation: enter-fade var(--settle) ease;
    gap: 0.3rem;
    border-radius: var(--radius-pill);
    border-color: transparent;
    background: var(--accent-wash);
    color: var(--accent);
    font-weight: 600;
  }

  /* In a course the bar also carries the three places in its middle; below a wide window the pill keeps only its arrow,
     so it never runs into them (its title and name still say what it is). */
  @media (max-width: 85rem) {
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
    animation: enter-fade var(--settle) ease;
    gap: 0.4rem;
    border-radius: var(--radius-pill);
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

  .pulse {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: currentColor;
    animation: studio-pulse 1.2s ease-in-out infinite;
  }

  .studio-status:not(.needs) .pulse {
    background: var(--accent);
  }

  @keyframes studio-pulse {
    50% {
      opacity: 0.3;
    }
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
      gap: 0.5rem;
    }
  }

  /* On a phone the three places tighten, so nothing scrolls sideways. */
  @media (max-width: 30rem) {
    .place {
      padding: 0.25rem 0.5rem;
    }
  }

  /* Connecting and reconnecting come and go with the host; they fade rather than blink. */
  .actions > [role='status'] {
    animation: enter-fade var(--settle) ease;
  }
</style>
