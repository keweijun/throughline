<script lang="ts">
  import { itemsOf, menu, type MenuItem } from '../lib/menu.svelte';
  import { pop } from '../lib/motion';

  /** The one menu on screen (ADR 0030): at the pointer for a right-click, under the button for a … menu. */
  let list = $state<HTMLElement>();
  let left = $state(0);
  let top = $state(0);
  const open = $derived(menu.current);
  const spec = $derived(open ? open.build() : null);
  const shown = $derived(itemsOf(spec));
  // A menu left with nothing to offer closes.
  $effect(() => {
    if (open && !shown.length) menu.close(false);
  });

  // Kept inside the window: shifted left from the right edge, and above the point (or the button) near the bottom.
  $effect(() => {
    if (!open || !list) return;
    const { width, height } = list.getBoundingClientRect();
    const x = open.align === 'end' ? open.x - width : open.x;
    let y = open.y;
    if (y + height > window.innerHeight - 8) y = (open.above ?? open.y) - height;
    left = Math.max(8, Math.min(x, window.innerWidth - width - 8));
    top = Math.max(8, Math.min(y, window.innerHeight - height - 8));
    // From the keyboard the first item has focus; from the pointer the menu does, so the arrow keys still work.
    (open.keyboard ? items()[0] : list)?.focus({ preventScroll: true });
  });

  const items = () => [...(list?.querySelectorAll<HTMLElement>('button:not(:disabled), a') ?? [])];

  function choose(item: MenuItem) {
    menu.close();
    item.run();
  }

  function onkeydown(event: KeyboardEvent) {
    // The menu's keys are its own: they do not scroll the page or reach the app's shortcuts.
    if (event.key !== 'Tab') event.stopPropagation();
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (index: number) => (event.preventDefault(), all[(index + all.length) % all.length]?.focus());
    if (event.key === 'ArrowDown') go(at + 1);
    else if (event.key === 'ArrowUp') go(at < 0 ? -1 : at - 1);
    else if (event.key === 'Home') go(0);
    else if (event.key === 'End') go(-1);
    else if (event.key === 'Escape') (event.preventDefault(), menu.close());
    else if (event.key === 'Tab') menu.close(false);
    else if (event.key.length === 1 && /\S/.test(event.key)) {
      // A letter moves to the next item starting with it, as in the system's menus.
      const letter = event.key.toLowerCase();
      const next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((b) => b.textContent?.trim().toLowerCase().startsWith(letter));
      if (next) (event.preventDefault(), next.focus());
    }
  }

  // A click or a right-click anywhere else closes it, as do the wheel, resizing and leaving the window.
  function away(event: Event) {
    if (!open || (event.target instanceof Node && list?.contains(event.target))) return;
    // A … button closes its own menu when clicked.
    const trigger = event.target instanceof Element ? event.target.closest('[data-menu-key]')?.getAttribute('data-menu-key') : null;
    if (event.type === 'pointerdown' && trigger && trigger === open.key) return;
    menu.close(false);
  }
</script>

<svelte:document onpointerdowncapture={away} />
<!-- The learner scrolling elsewhere closes it; the page scrolling itself (a smooth scroll settling) does not. -->
<svelte:window
  onwheelcapture={away}
  onresize={() => menu.close(false)}
  onblur={() => menu.close(false)}
/>

<!-- Each item's icon, in a column every item keeps, so the labels line up. -->
{#snippet icon(item: MenuItem)}
  <span class="icon" aria-hidden="true">
    {#if item.icon}
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
        {#each item.icon as [tag, attributes], index (index)}<svelte:element this={tag} {...attributes} />{/each}
      </svg>
    {/if}
  </span>
{/snippet}

{#if open && shown.length}
  <ul
    bind:this={list}
    class="context-menu"
    role="menu"
    tabindex="-1"
    aria-label={spec?.label}
    style:left="{left}px"
    style:top="{top}px"
    transition:pop={{ from: 'above' }}
    oncontextmenu={(event) => event.preventDefault()}
    {onkeydown}
  >
    {#each shown as item, index (index)}
      <li role="none" class:danger={item.danger} class:divided={index > 0 && item.danger && !shown[index - 1].danger}>
        {#if item.href}
          <a role="menuitem" tabindex="-1" href={item.href} onclick={() => choose(item)}>{@render icon(item)}{item.label}</a>
        {:else}
          <button role="menuitem" tabindex="-1" disabled={item.disabled} onclick={() => choose(item)}>{@render icon(item)}{item.label}</button>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .context-menu {
    position: fixed;
    z-index: 1000;
    display: grid;
    min-width: 11rem;
    max-width: 20rem;
    margin: 0;
    padding: 0.3rem;
    list-style: none;
    border: 1px solid var(--rule);
    border-radius: 10px;
    background: var(--sheet);
    box-shadow: var(--shadow);
    transform-origin: top left;
  }

  .context-menu:focus {
    outline: none;
  }

  /* As in the app's other menus, one rule at most: above what removes or skips. */
  .divided {
    margin-top: 0.2rem;
    padding-top: 0.2rem;
    border-top: 1px solid var(--rule);
  }

  button,
  a {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    width: 100%;
    padding: 0.4rem 0.6rem;
    border: 0;
    border-radius: var(--radius);
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: var(--step--1);
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }

  button:hover:not(:disabled),
  button:focus-visible,
  a:hover,
  a:focus-visible {
    background: var(--accent-wash);
    outline: none;
    text-decoration: none;
  }

  button:disabled {
    color: var(--pencil);
    cursor: default;
  }

  .icon {
    display: inline-grid;
    flex: none;
    place-items: center;
    width: 1rem;
    height: 1rem;
    color: var(--pencil);
  }

  .danger button {
    color: var(--danger);
  }

  .danger .icon {
    color: inherit;
  }

  .danger button:hover:not(:disabled),
  .danger button:focus-visible {
    background: var(--danger-wash);
  }
</style>
