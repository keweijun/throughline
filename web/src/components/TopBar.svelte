<script lang="ts">
  import { ChevronsUpDown } from 'lucide';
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
      <button id="switch-course" class="switch" title={t('Switch course')} aria-expanded={expanded} aria-controls="app-sidebar" onclick={switchCourse}>
        <span>{app.state?.course.title}</span><Icon icon={ChevronsUpDown} size={16} />
      </button>
    {/if}
    {#if studying && place === 'study'}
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
    <div class="places" role="group" aria-label={t("This course")}>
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
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    flex: none;
    gap: 1rem;
    height: var(--topbar);
    padding-inline: 1.25rem;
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
    padding: 0.5rem;
    background: none;
    border: 0;
    border-radius: var(--radius);
    cursor: pointer;
    font-size: 1rem;
    font-weight: 650;
    letter-spacing: -0.02em;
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
    grid-auto-columns: 7rem;
    gap: 0.25rem;
  }

  .place {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.45rem;
    min-height: 2.4rem;
    padding: 0.35rem 0.65rem;
    border: 0;
    border-radius: var(--radius-s);
    background: transparent;
    color: var(--pencil);
    font-size: var(--step-0);
    font-weight: 550;
    cursor: pointer;
  }

  .switch:hover,
  .place:hover {
    background: var(--accent-wash);
    color: var(--accent);
  }

  /* The open place carries a ribbon in the colour of the line on the book. */
  .place[aria-current] {
    background: var(--navy);
    color: white;
    font-weight: 650;
  }

  .place[aria-current]::before {
    content: '';
    flex: none;
    width: 0.62rem;
    height: 1rem;
    background: var(--yellow);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 76%, 0 100%);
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
      grid-template-columns: minmax(0, 1fr) auto auto;
      padding-inline: 0.25rem;
      gap: 0.25rem;
    }

    .places {
      grid-auto-columns: auto;
    }

    .place[aria-current]::before {
      display: none;
    }
  }

  /* On a phone the three places tighten, so nothing scrolls sideways. */
  @media (max-width: 30rem) {
    .switch {
      padding-inline: 0.25rem;
      gap: 0.2rem;
    }

    .place {
      padding: 0.25rem 0.5rem;
    }
  }

  /* Connecting and reconnecting come and go with the host; they fade rather than blink. */
  .actions > [role='status'] {
    animation: enter-fade var(--settle) ease;
  }
</style>
