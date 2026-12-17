<script lang="ts">
  import { courseColour } from '../lib/courseColour';
  import { tick } from 'svelte';
  import { LayoutGrid, CircleHelp, Settings, PanelLeftClose, PanelLeftOpen } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import type { LibraryCourse } from '../lib/types';
  import Icon from './Icon.svelte';

  let { expanded = $bindable() }: { expanded: boolean } = $props();
  let filter = $state('');
  let search = $state<HTMLInputElement>();
  let returnTo: HTMLElement | null = null;

  expanded = read();
  function read() {
    try {
      return localStorage.getItem('sidebar-expanded') === '1';
    } catch {
      return false;
    }
  }

  // The course name takes keyboard users straight to the filter and Escape returns them to it.
  export async function switchCourse() {
    if (expanded) return close();
    returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setExpanded(true);
    await tick();
    search?.focus();
  }

  export function close() {
    const trigger = returnTo?.isConnected ? returnTo : document.getElementById('toggle-sidebar');
    setExpanded(false);
    trigger?.focus();
  }

  function setExpanded(value: boolean) {
    filter = '';
    expanded = value;
    if (!value) returnTo = null;
    try {
      localStorage.setItem('sidebar-expanded', value ? '1' : '0');
    } catch {
      // Kept for this visit.
    }
  }

  $effect(() => {
    if (!app.library) void app.loadLibrary(true);
  });

  // The courses that can be opened, in the library's order; an archived course only while it is the open one.
  const courses = $derived(
    (app.library?.courses ?? []).filter((c) => !c.error && c.concepts && (!c.archived || c.path === app.library?.active)),
  );
  const query = $derived(filter.trim().toLocaleLowerCase());
  const matching = $derived(
    courses.filter((c) => [c.title, c.cover?.name, c.current, c.name].some((text) => text?.toLocaleLowerCase().includes(query))),
  );

  const isOpen = (course: LibraryCourse) => !app.libraryOpen && course.path === app.library?.active;
  function open(course: LibraryCourse) {
    if (app.phone) close();
    filter = '';
    if (course.path === app.library?.active) app.libraryOpen = false;
    else void app.openCourse(course.name);
  }
</script>

<nav id="app-sidebar" class="sidebar" class:expanded aria-label={t('Throughline')}>
  <div class="top">
    <button
      id="toggle-sidebar"
      class="row brand" class:rail-tool={!expanded}
      title={expanded ? t('Collapse the sidebar') : undefined}
      onclick={() => setExpanded(!expanded)}
      aria-expanded={expanded}
      aria-label={expanded ? t('Collapse the sidebar') : t('Expand the sidebar')}
      data-tip={t('Expand the sidebar')}
    >
      <svg class="mark" viewBox="0 0 32 32" width="28" height="28" aria-hidden="true"><rect width="32" height="32" rx="7.5" fill="var(--logo)" /><path d="M6.5 9.2c3.4-1.5 6.6-1.5 9 0v15.6c-2.4-1.5-5.6-1.5-9 0z" fill="#fbfcfd" opacity=".78" /><path d="M16.5 9.2c2.4-1.5 5.6-1.5 9 0v15.6c-3.4-1.5-6.6-1.5-9 0z" fill="#fbfcfd" /><path d="M3.8 20.6c4.6 0 6.3-6.9 12.2-6.9s7.6 6.9 12.2 6.9" fill="none" stroke="var(--logo)" stroke-width="4.6" stroke-linecap="round" /><path d="M3.8 20.6c4.6 0 6.3-6.9 12.2-6.9s7.6 6.9 12.2 6.9" fill="none" stroke="var(--yellow)" stroke-width="2.5" stroke-linecap="round" /></svg>
      {#if !expanded}
        <span class="expand"><Icon icon={PanelLeftOpen} /></span>
      {:else}
        <span class="label brand-name">{t('Throughline')}</span><span class="collapse"><Icon icon={PanelLeftClose} /></span>
      {/if}
    </button>

    <button id="open-courses" class="row" class:rail-tool={!expanded} aria-current={app.libraryOpen ? 'page' : undefined} onclick={() => { if (app.phone && expanded) close(); app.showLibrary(); }} aria-label={t('All courses')} data-tip={expanded ? undefined : t('All courses')}>
      <span class="glyph"><Icon icon={LayoutGrid} /></span>
      {#if expanded}<span class="label">{t('All courses')}</span>{/if}
    </button>

    {#if expanded && courses.length}
      <div class="rule" aria-hidden="true"></div>
      <input bind:this={search} type="search" placeholder={t('Find a course')} aria-label={t('Find a course')} bind:value={filter} />
      <ul class="course-list" aria-label={t('Courses')}>
        {#each matching as course (course.path)}
          {@const name = course.title ?? course.name}
          <li>
            <button class="row course" style:--course-ink={courseColour(name)} aria-current={isOpen(course) ? 'page' : undefined} onclick={() => open(course)} aria-label={name} title={name}>
              <span class="label">{name}</span>
              {#if course.current}<small>{course.current}</small>{/if}
            </button>
          </li>
        {:else}
          <li class="none">{t('No matching courses')}</li>
        {/each}
      </ul>
    {/if}
  </div>

  <div class="bottom">
    <button id="open-help" class="row" class:rail-tool={!expanded} onclick={() => (app.helpOpen = true)} aria-label={t('Help')} data-tip={t('Help and keyboard shortcuts (?)')}>
      <span class="glyph"><Icon icon={CircleHelp} /></span>
      {#if expanded}<span class="label">{t('Help')}</span>{/if}
    </button>
    <button id="open-settings" class="row" class:rail-tool={!expanded} onclick={() => (app.settingsOpen = true)} aria-label={t('Settings')} data-tip={t('Settings: teacher, appearance and about')}>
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
    padding: 0.65rem min(0.65rem, (var(--sidebar) - var(--tool-size)) / 2);
    z-index: 29;
    color-scheme: dark;
    --accent: var(--accent-hover);
    --ink: #fff;
    --ink-soft: #dce2f2;
    --pencil: #b3bdd6;
    --rule: #ffffff30;
    --accent-wash: #ffffff18;
    --field-ring: 0 0 0 3px var(--accent-wash);
    background: var(--nav);
    transition: width var(--move) var(--ease-in-out);
  }

  .sidebar.expanded {
    width: min(16rem, 100vw);
    overflow: hidden;
  }

  .expanded :is(input, .course-list) {
    animation: enter-fade var(--settle) var(--ease-out);
  }

  .top,
  .bottom {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
    min-width: 0;
  }

  /* A long library scrolls inside the list, so Help and Settings stay at the foot. */
  .top {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
    min-width: 0;
    min-height: var(--tool-size);
    flex: none;
    outline-offset: -2px;
    padding: 0 calc((var(--tool-size) - 1.75rem) / 2);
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
    background: var(--nav-selected);
    color: var(--ink);
    font-weight: 600;
  }

  .brand {
    padding-inline: calc((var(--tool-size) - 2rem) / 2);
    margin-bottom: 1rem;
  }

  .expand {
    position: absolute;
    display: grid;
    opacity: 0;
  }

  .expand,
  .mark {
    transition: opacity var(--quick) var(--ease-out);
  }

  .brand.rail-tool:is(:hover, :focus-visible) .expand {
    opacity: 1;
  }

  .brand.rail-tool:is(:hover, :focus-visible) .mark {
    opacity: 0;
  }

  .brand-name {
    flex: 1;
    font-family: var(--serif);
    font-size: 1.12rem;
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
    animation: enter-fade var(--settle) var(--ease-out);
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
    gap: 0.25rem;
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

  .mark {
    flex: none;
    width: 2rem;
    height: 2rem;
  }

  .sidebar:not(.expanded) .row {
    align-self: start;
    justify-self: start;
    width: var(--tool-size);
    border-radius: var(--radius-pill);
    justify-content: center;
    padding-inline: 0;
  }

  .course {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: center;
    gap: 0.18rem;
    min-height: 3.65rem;
    position: relative;
    padding-inline: 1rem 0.55rem;
    font-size: 0.875rem;
  }

  /* The course's own mark: its colour, which nothing else in the interface takes (lib/courseColour.ts). */
  .course::before {
    content: '';
    position: absolute;
    inset: 0.85rem auto 0.85rem 0.35rem;
    width: 3px;
    border-radius: var(--radius-pill);
    background: var(--course-ink);
  }

  .course small {
    opacity: 0.82;
    font-size: var(--step--2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .none {
    padding: 1rem 0.5rem;
    color: var(--ink-soft);
    font-size: var(--step--1);
  }

  input {
    font-size: var(--step--1);
    background: var(--accent-wash);
    border-color: var(--rule);
    color: var(--ink);
  }

  input::placeholder {
    color: var(--ink-soft);
    opacity: 1;
  }

  @media (max-width: 56rem) {
    .sidebar {
      position: absolute;
      left: 0;
    }

    .sidebar.expanded {
      padding-inline: 0.65rem;
      z-index: 32;
      box-shadow: var(--shadow);
    }
  }
</style>
