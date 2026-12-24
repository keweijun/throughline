<script lang="ts">
  import CourseSwitcher from './CourseSwitcher.svelte';
  import { BookOpen, Menu, RotateCcw, Sparkles } from 'lucide';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { live } from '../lib/live.svelte';
  import { studio } from '../lib/studio.svelte';
  import { reviewShown, showLearn, showReview, showStudio, studioShown } from '../lib/places.svelte';
  import { host } from '../lib/host.svelte';

  let { local }: { local: boolean } = $props();
  const studying = $derived(live.loaded && !app.libraryOpen);
  // Whether Codex is already busy in this course's Studio, say in a chat left running before a reload; asking does not
  // start Codex. Events keep it current from then on.
  let activityAsked = false;
  $effect(() => {
    if (studying && !activityAsked && host.offer.studio !== false) {
      activityAsked = true;
      void studio.loadActivity();
    }
  });

  const suggested = $derived([...live.rows('memory_entries').values()].filter((e) => e.status === 'suggested').length);

  // Studio, Learn or Review: the reading column shows one of them.
  const place = $derived(app.courseOpen ? 'studio' : reviewShown() ? 'review' : 'study');
</script>

<header class="topbar" class:studying class:over={app.listShown}>
  <div class="start">
    {#if host.slots.barStart}<host.slots.barStart />{/if}
    {#if studying && host.offer.library}
      <CourseSwitcher />
    {:else if local && (app.libraryOpen ? app.libraryView === 'new' : app.openError)}
      <!-- The way back to the list from New course or a course that could not open; the list names itself. -->
      <button id="open-courses" class="btn btn-quiet library" aria-label={t('All courses')}
        onclick={() => app.showLibrary()}>
        <Icon icon={BookOpen} />{t('All courses')}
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
    <div
      class="places"
      class:learn={(place === 'study' && host.offer.studio !== false) || (place === 'review' && host.offer.studio === false)}
      class:review={place === 'review' && host.offer.studio !== false}
      role="group"
      aria-label={t("This course")}
    >
      {#if host.offer.studio !== false}
      <button
        id="open-course"
        class="place" aria-label={t("Studio")}
        aria-current={place === 'studio' ? 'page' : undefined}
        title={t("Codex working on this course: changes, files, sheets and mock exams")}
        onclick={() => showStudio()}
      >
        <span class="narrow-only"><Icon icon={Sparkles} size={16} /></span><span class="wide-only">{t("Studio")}</span>{#if suggested}<span class="dot" aria-label={t("A preference to confirm")}></span>{/if}
      </button>
      {/if}
      <button id="open-study" class="place" aria-label={t("Learn")} aria-current={place === 'study' ? 'page' : undefined} onclick={() => showLearn()}>
        <span class="narrow-only"><Icon icon={BookOpen} size={16} /></span><span class="wide-only">{t("Learn")}</span>
      </button>
      <button
        id="open-review"
        class="place" aria-label={t("Review")}
        aria-current={place === 'review' ? 'page' : undefined}
        title={t("Answer questions from memory on what you have studied")}
        onclick={() => showReview()}
      >
        <span class="narrow-only"><Icon icon={RotateCcw} size={16} /></span><span class="wide-only">{t("Review")}</span>
      </button>
    </div>
  {/if}

  <div class="actions">
    {#if host.slots.barEnd}<host.slots.barEnd />{/if}
    {#if live.key && live.connection !== 'live' && !(app.updating && !app.updating.failed)}
      <span class="chip chip-caution" role="status">
        {live.connection === 'connecting' ? t("Connecting…") : t("Reconnecting · your work is saved")}
      </span>
    {/if}
    {#if studying && host.offer.studio !== false && !studioShown() && (studio.waiting.length || studio.working.length)}
      <!-- What Codex is doing in Studio, on every page; the question itself stays in Studio's transcript. -->
      <button
        aria-label={studio.waiting.length ? t("Studio needs you") : t("Studio working…")}
        class="btn btn-small studio-status"
        class:needs={studio.waiting.length > 0}
        onclick={() => showStudio({ thread: studio.attention })}
        title={studio.waiting.length ? t("Codex is waiting for your answer in Studio") : t("Codex is working on your course in Studio")}
      >
        <span class="live-dot" aria-hidden="true"></span>
        <span class="notice-label">{studio.waiting.length ? t("Studio needs you") : t("Studio working…")}</span>
      </button>
    {/if}
  </div>
</header>

<style>
  .topbar {
    position: relative;
    --course-label: 1rem;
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

  /* The library list has nothing to put in the bar, so the list scrolls under it to the window's top (App.svelte pads
     the stage by the bar's height) rather than being cut off along an empty strip. */
  .topbar.over {
    position: absolute;
    inset: 0 0 auto;
    pointer-events: none;
  }

  /* Only the bar's empty space lets the pointer through: a notice, or what a host adds, still takes it. */
  .topbar.over :is(.start, .actions) > :global(*) {
    pointer-events: auto;
  }

  .start {
    display: flex;
    align-items: center;
    min-width: 0;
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
    border-radius: var(--radius);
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
    position: relative;
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.45rem;
    min-height: var(--tool-size);
    padding: 0.35rem 0.65rem;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--ink-soft);
    font-size: var(--course-label);
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
  }

  .place:not([aria-current]):hover {
    background: var(--ground);
    color: var(--ink);
  }

  .place[aria-current] {
    color: var(--accent);
    font-weight: 700;
  }

  /* The dot sits in the corner, so the label keeps its place and its one line. */
  .dot {
    position: absolute;
    top: 0.4rem;
    right: 0.4rem;
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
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

  .library {
    color: var(--ink-soft);
  }

  /* In a course the bar also carries the places in its middle; below a wide window the notice keeps only its dot, so it
     never runs into them (its title and name still say what it is). */
  @container course-bar (max-width: 76rem) {
    .topbar.studying .actions > [role='status'] {
      overflow: hidden;
      white-space: normal;
      font-size: var(--step--2);
    }

    .topbar.studying .studio-status {
      width: var(--control-small);
      padding: 0;
    }

    .topbar.studying .notice-label {
      display: none;
    }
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
  }

  /* On a phone the three places tighten, so nothing scrolls sideways. */
  @media (max-width: 30rem) {
    .places {
      --gap: 0px;
    }
  }

  /* Connecting and reconnecting come and go with the host; they fade rather than blink. */
  .actions > [role='status'] {
    animation: enter-fade var(--settle) var(--ease-out);
  }
</style>
