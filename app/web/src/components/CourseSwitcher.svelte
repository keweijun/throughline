<script lang="ts">
  import { tick } from 'svelte';
  import { Check, ChevronsUpDown } from 'lucide';
  import Icon from './Icon.svelte';
  import { t } from '../lib/i18n.svelte';
  import { courseColour } from '../lib/courseColour';
  import { course as app } from '../lib/course.svelte';
  import { live } from '../lib/live.svelte';
  import { host } from '../lib/host.svelte';

  let open = $state(false);
  let filter = $state('');
  let root: HTMLElement;
  let button: HTMLButtonElement;
  let search = $state<HTMLInputElement>();
  // Today's course picker over the session's courses; All courses comes with the library lane.
  const title = $derived(app.title);
  const matches = $derived(app.courses.filter((c) => c.title.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase())));
  const openCourse = (key: string) => (host.openCourse ? host.openCourse(key) : (location.search = `?course=${encodeURIComponent(key)}`));

  $effect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!root.contains(e.target as Node)) open = false; };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
    };
  });

  function close() {
    open = false;
    button.focus();
  }

  async function toggle() {
    if (open) return close();
    filter = '';
    open = true;
    await tick();
    search?.focus();
  }

  function keys(event: KeyboardEvent) {
    if (!open || event.isComposing) return;
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const items = [...root.querySelectorAll<HTMLElement>('input, .choice')];
      const at = items.indexOf(event.target as HTMLElement);
      items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (event.key === 'Enter' && event.target === search) {
      root.querySelector<HTMLElement>('.choice')?.click();
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="picker" bind:this={root} onkeydown={keys}>
  <button id="switch-course" class="switch" bind:this={button} style:--course-ink={courseColour(title)}
    title={t('Switch course')} aria-expanded={open} aria-controls="course-picker" onclick={toggle}>
    <span>{title}</span><Icon icon={ChevronsUpDown} size={16} />
  </button>
  {#if open}
    <nav id="course-picker" aria-label={t('Switch course')}>
      <input type="search" bind:this={search} bind:value={filter} placeholder={t('Find a course')} aria-label={t('Find a course')} />
      <div class="course-list">
        {#each matches as c (c.key)}
          {@const current = c.key === live.key}
          <button class="choice" style:--course-ink={courseColour(c.title)} aria-label={c.title}
            aria-current={current ? 'page' : undefined} onclick={() => { close(); if (!current) openCourse(c.key); }}>
            <span>{c.title}</span>
            {#if current}<Icon icon={Check} size={16} />{/if}
          </button>
        {:else}<p>{t('No matching courses')}</p>{/each}
      </div>
    </nav>
  {/if}
</div>

<style>
  .picker { position: relative; min-width: 0; }
  .switch, .choice {
    border: 0;
    background: transparent;
    display: flex;
    align-items: center;
    gap: .625rem;
    border-radius: var(--radius);
    text-decoration: none;
    text-align: left;
    font-weight: 600;
    cursor: pointer;
    color: var(--ink);
    padding: .625rem .75rem;
  }
  .switch { max-width: 100%; letter-spacing: -.02em; }
  .switch span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .switch :global(svg), p { color: var(--pencil); }
  .picker :global(svg) { flex: none; }
  .switch::before, .choice::before {
    content: '';
    width: 4px;
    height: 1.15rem;
    background: var(--course-ink);
    border-radius: var(--radius-s);
    flex: none;
  }
  nav {
    position: absolute;
    inset: calc(100% + .5rem) auto auto 0;
    width: min(22rem, 76vw);
    padding: .5rem;
    border-radius: var(--radius-l);
    border: 1px solid var(--rule);
    background: var(--raised);
    box-shadow: var(--shadow);
    font-size: var(--step-0);
    animation: enter-drop var(--quick) var(--ease-out);
  }
  input { width: 100%; }
  .course-list { display: grid; gap: .125rem; margin: .5rem 0; max-height: 50vh; overflow: auto; }
  .choice { width: 100%; outline-offset: -2px; min-height: var(--tool-size); }
  .choice span { flex: 1; overflow-wrap: anywhere; }
  p { margin: .625rem; }
  .switch:hover, [aria-expanded=true], .choice:hover, [aria-current] { background: var(--accent-wash); color: var(--accent); }
  @container course-bar (max-width: 30rem) { .switch { padding-inline: .25rem; gap: .2rem; } }
</style>
