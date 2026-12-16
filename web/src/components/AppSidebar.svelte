<script lang="ts">
  import { Library, LayoutGrid, CircleHelp, Settings, PanelLeftClose, Search, PanelsTopLeft } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import { inkFor, relay } from '../lib/design';
  import type { LibraryCourse } from '../lib/types';
  import Icon from './Icon.svelte';

  let filter = $state('');
  let expanded = $state(read());
  function read() {
    try {
      return localStorage.getItem(relay ? 'relay-expanded' : 'folio-expanded') === '1';
    } catch {
      return false;
    }
  }
  export function toggle() {
    setExpanded(!expanded);
  }

  function setExpanded(value: boolean) {
    filter = '';
    expanded = value;
    try {
      localStorage.setItem(relay ? 'relay-expanded' : 'folio-expanded', value ? '1' : '0');
    } catch {
      // Kept for this visit.
    }
  }

  const studying = $derived(!!app.state && !app.libraryOpen);

  $effect(() => {
    if (!app.library) void app.loadLibrary(true);
  });

  // The courses that can be opened, in the library's order; an archived course only while it is the open one.
  const courses = $derived(
    (app.library?.courses ?? []).filter((c) => !c.error && c.concepts && (!c.archived || c.path === app.library?.active)),
  );
  const matching = $derived(courses.filter(c => [c.title, c.cover?.name, c.current, c.name]
    .some(text => text?.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()))));

  const isOpen = (course: LibraryCourse) => !app.libraryOpen && course.path === app.library?.active;
  function open(course: LibraryCourse) {
    filter = '';
    if (course.path === app.library?.active) app.libraryOpen = false;
    else void app.openCourse(course.name);
  }
</script>

<nav class="sidebar" class:expanded aria-label={t('Throughline')}>
  <div class="top">
    <button
      id="toggle-sidebar"
      class="row brand"
      onclick={toggle}
      aria-expanded={expanded}
      aria-label={expanded ? t('Collapse the sidebar') : t('Expand the sidebar')}
      title={expanded ? t('Collapse the sidebar') : t('Expand the sidebar')}
    >
      <svg class="mark" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><rect width="32" height="32" rx="7.5" fill="var(--logo)" /><path d="M6.5 9.2c3.4-1.5 6.6-1.5 9 0v15.6c-2.4-1.5-5.6-1.5-9 0z" fill="#fbfcfd" opacity=".78" /><path d="M16.5 9.2c2.4-1.5 5.6-1.5 9 0v15.6c-3.4-1.5-6.6-1.5-9 0z" fill="#fbfcfd" /><path d="M3.8 20.6c4.6 0 6.3-6.9 12.2-6.9s7.6 6.9 12.2 6.9" fill="none" stroke="var(--logo)" stroke-width="4.6" stroke-linecap="round" /><path d="M3.8 20.6c4.6 0 6.3-6.9 12.2-6.9s7.6 6.9 12.2 6.9" fill="none" stroke="#f0d25c" stroke-width="2.5" stroke-linecap="round" /></svg>
      {#if expanded}<span class="label brand-name">{t('Throughline')}</span><span class="collapse"><Icon icon={PanelLeftClose} /></span>{/if}
    </button>

    <button id="open-courses" class="row" aria-current={app.libraryOpen ? 'page' : undefined} onclick={() => app.showLibrary()} aria-label={t('All courses')} title={expanded ? undefined : t('All courses')}>
      <span class="glyph"><Icon icon={relay ? LayoutGrid : Library} /></span>
      {#if expanded || !relay}<span class="label">{t('All courses')}</span>{/if}
    </button>

    {#if studying}
      <!-- Finding something in this course is a way of getting somewhere, so it sits with the other ways. -->
      <button id="open-search" class="row" onclick={() => (app.searchOpen = true)} title={expanded ? undefined : t('Search this course (Shift Shift)')} aria-label={t('Search this course')}>
        <span class="glyph"><Icon icon={Search} /></span>
        {#if expanded || !relay}<span class="label">{expanded ? t('Search this course') : t('Search')}</span>{/if}
      </button>
    {/if}

    {#if relay && !expanded}
      <button class="row" onclick={() => setExpanded(true)} aria-label={t('Switch course')} title={t('Switch course')}>
        <span class="glyph"><Icon icon={PanelsTopLeft} /></span>
      </button>
    {:else if courses.length}
      <div class="rule" aria-hidden="true"></div>
      {#if expanded}
        <input type="search" placeholder={t('Find a course')} aria-label={t('Find a course')} bind:value={filter} />
      {/if}
      <ul class="course-list" aria-label={t('Courses')}>
        {#each matching as course (course.path)}
          {@const name = course.title ?? course.name}
          <li data-print-ink={inkFor(course.name)}>
            <button class="row course" aria-current={isOpen(course) ? 'page' : undefined} onclick={() => open(course)} aria-label={name} title={name}>
              <span class="label">{expanded ? name : course.cover?.name ?? name}</span>
              {#if expanded && course.current}<small>{course.current}</small>{/if}
            </button>
          </li>
        {:else}
          <li class="none">{t('No matching courses')}</li>
        {/each}
      </ul>
    {/if}
  </div>

  <div class="bottom">
    <button id="open-help" class="row" onclick={() => (app.helpOpen = true)} aria-label={t('Help')} title={t('Help and keyboard shortcuts (?)')}>
      <span class="glyph"><Icon icon={CircleHelp} /></span>
      {#if expanded}<span class="label">{t('Help')}</span>{/if}
    </button>
    <button id="open-settings" class="row" onclick={() => (app.settingsOpen = true)} aria-label={t('Settings')} title={t('Settings: teacher, appearance and about')}>
      <span class="glyph"><Icon icon={Settings} />{#if app.update?.available}<span class="dot" title={t('Update available')}></span>{/if}</span>
      {#if expanded}<span class="label">{t('Settings')}</span>{/if}
    </button>
  </div>
</nav>

<style>
  .sidebar {
    display: flex;
    flex: none;
    flex-direction: column;
    justify-content: space-between;
    gap: 0.5rem;
    width: var(--sidebar);
    height: 100dvh;
    padding: 0.7rem 0.55rem;
    border-right: 1px solid var(--rule);
    background: var(--nav);
    overflow: hidden;
    transition: width var(--move) var(--ease-in-out);
  }

  .sidebar.expanded {
    width: 16rem;
  }

  .top,
  .bottom {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.2rem;
    min-width: 0;
  }

  /* A long library scrolls inside the list, so Help and Settings stay at the foot. */
  .top {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  /* Every row spans the column, a course's inside its list item too, so collapsed icons and letters share one centre. */
  .row {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
    min-width: 0;
    min-height: 2.6rem;
    padding: 0 0.45rem;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--ink-soft);
    font: inherit;
    font-size: var(--step--1);
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }

  .row:hover {
    background: var(--accent-wash);
    color: var(--ink);
  }

  .row[aria-current='page'] {
    background: var(--raised);
    color: var(--ink);
    font-weight: 600;
    box-shadow: 0 1px 2px var(--shadow-near), 0 0 0 1px color-mix(in srgb, var(--rule) 70%, transparent);
  }

  .brand {
    padding-inline: 0.3rem;
    margin-bottom: 0.4rem;
  }

  .brand:hover {
    background: transparent;
  }

  .brand-name {
    flex: 1;
    font-family: var(--serif);
    font-size: var(--step-0);
    font-weight: 600;
    color: var(--ink);
  }

  .collapse {
    display: inline-flex;
    color: var(--pencil);
  }

  .glyph {
    position: relative;
    display: inline-flex;
    flex: none;
    justify-content: center;
    width: 1.75rem;
  }

  .label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    animation: enter-fade var(--settle) ease;
  }

  .rule {
    height: 1px;
    margin: 0.5rem 0.3rem;
    background: var(--rule);
  }

  .course-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    flex: 0 1 auto;
    align-content: start;
    min-height: 0;
    overflow-y: auto;
    gap: 0.2rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .dot {
    position: absolute;
    top: -0.1rem;
    right: 0.15rem;
    width: 0.45rem;
    height: 0.45rem;
    border-radius: var(--radius-pill);
    background: var(--marker);
  }

  .mark { flex: none; }
  .sidebar:not(.expanded) .row { justify-content: center; padding-inline: 0; }
  .sidebar:not(.expanded) .top .row { flex-direction: column; gap: 4px; }
  .course { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); align-content: center; gap: 1px; }
  .expanded .course { min-height: 3.6rem; padding-inline: 1rem .6rem; }
  .course small { color: inherit; opacity: .78; font-size: .75rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .none { padding: 1rem .5rem; font-size: var(--step--1); }
  input { font-size: var(--step--1); margin-bottom: .5rem; }
</style>
