<script lang="ts">
  import CourseSwitcher from './CourseSwitcher.svelte';
  import { BookOpen, Menu } from 'lucide';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { live } from '../lib/live.svelte';
  import { host } from '../lib/host.svelte';

  // Today's top bar: the course switcher, the course's places (Learn only for now: Studio and Review come with their
  // lanes) and the connection notice.
  const studying = $derived(live.loaded);
</script>

<header class="topbar" class:studying>
  <div class="start">
    {#if host.slots.barStart}<host.slots.barStart />{/if}
    {#if studying}
      {#if host.offer.library}<CourseSwitcher />{/if}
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
    <div class="places learn" role="group" aria-label={t("This course")}>
      <button id="open-study" class="place" aria-label={t("Learn")} aria-current="page">
        <span class="narrow-only"><Icon icon={BookOpen} size={16} /></span><span class="wide-only">{t("Learn")}</span>
      </button>
    </div>
  {/if}

  <div class="actions">
    {#if host.slots.barEnd}<host.slots.barEnd />{/if}
    {#if live.connection !== 'live'}
      <span class="chip chip-caution" role="status">
        {live.connection === 'connecting' ? t("Connecting…") : t("Reconnecting · your work is saved")}
      </span>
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

  .place {
    display: inline-flex;
    justify-content: center;
    align-items: center;
    gap: 0.45rem;
    min-height: 2.4rem;
    padding: 0.35rem 0.65rem;
    border: 0;
    border-radius: var(--radius);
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

  .place[aria-current] {
    color: var(--accent);
    font-weight: 700;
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
