<script lang="ts">
  import { locale, t } from '../lib/i18n.svelte';
  import { concepts, type ConceptNode } from '../lib/concepts.svelte';
  import { course } from '../lib/course.svelte';
  import { live } from '../lib/live.svelte';
  import { markdown } from '../lib/markdown';
  import HoverCard, { HoverTimer } from './HoverCard.svelte';

  /**
   * The card a concept link opens, as a citation's peek does for a page. Hover (or focus) a linked word to see
   * what the idea is in one sentence, whether it was taught and where, and what it rests on, what uses it and what it
   * is easily confused with. A neighbour opens in the same card, with Back, so the learner can follow a thread without
   * leaving the lesson. Click a link to pin the card; Escape or a click elsewhere closes it.
   */
  let id = $state<string | null>(null);
  let trail = $state<string[]>([]);
  let pinned = $state(false);
  let rect = $state<DOMRect | null>(null);
  let card: HTMLElement | undefined = $state();
  const timer = new HoverTimer(() => close());

  // The open course's graph loads with the course.
  $effect(() => {
    if (live.key && live.loaded) void concepts.load();
  });

  // Links to concepts the graph knows look like links; the rest stay plain words. Marked as text is drawn and when the
  // graph changes.
  function mark(root: ParentNode = document) {
    for (const link of root.querySelectorAll<HTMLElement>('button.concept-link[data-concept]')) link.classList.toggle('known', !!concepts.node(link.dataset.concept!));
  }
  $effect(() => {
    void concepts.graph;
    mark();
    // Only added elements are looked at, and only when they hold a concept link.
    const observer = new MutationObserver((changes) => {
      for (const change of changes)
        for (const added of change.addedNodes)
          if (added instanceof Element && (added.matches('button.concept-link') || added.querySelector('button.concept-link'))) mark(added.parentElement ?? added);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  });

  const node = $derived(id ? concepts.node(id) : undefined);
  const around = $derived(id ? concepts.around(id) : null);
  const section = $derived(node ? course.section(node.section) : undefined);
  // The chapter's number on the route, from 1.
  const chapterNumber = (sectionId: string) => course.chapters.findIndex((c) => c.section_ids.includes(sectionId)) + 1;
  const linkOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('button.concept-link[data-concept]') : null);

  function open(anchor: HTMLElement, pin: boolean) {
    const next = anchor.dataset.concept!;
    if (!concepts.node(next)) return; // a concept the graph does not know (or no graph): the words stay plain text
    rect = anchor.getBoundingClientRect();
    trail = [];
    id = next;
    pinned = pin;
  }

  function enter(event: Event) {
    const link = linkOf(event.target);
    if (link && !(pinned && id)) timer.enter(!!id, () => open(link, false), event.type === 'focusin');
  }

  function leave(event: Event) {
    if (!pinned && linkOf(event.target)) timer.leave();
  }

  function click(event: MouseEvent) {
    const link = linkOf(event.target);
    if (link) {
      event.preventDefault();
      timer.stay();
      open(link, true);
      return;
    }
    // A click inside the card (a neighbour, Back) keeps it; the card may have redrawn under the click, so test the path.
    if (id && card && !event.composedPath().includes(card)) close();
  }

  function close() {
    id = null;
    rect = null;
    pinned = false;
    trail = [];
  }

  function go(next: ConceptNode) {
    if (id) trail = [...trail, id];
    id = next.id;
    pinned = true;
  }

  function back() {
    id = trail.at(-1) ?? id;
    trail = trail.slice(0, -1);
  }

  // A neighbour in another chapter says which.
  const chapterLabel = (n: ConceptNode) => (node && chapterNumber(n.section) !== chapterNumber(node.section) ? t('Chapter {number}', { number: chapterNumber(n.section) }) : '');
</script>

<svelte:document onpointerover={enter} onpointerout={leave} onfocusin={enter} onfocusout={leave} onclick={click} onkeydown={(e) => e.key === 'Escape' && timer.close()} />
<svelte:window onscrollcapture={() => !pinned && timer.close()} />

{#if node && around && rect}
  <HoverCard anchor={rect} size="wide" interactive label={node.name} onpointerenter={() => timer.stay()} onpointerleave={() => !pinned && timer.leave()}>
    <div class="body" bind:this={card}>
      <p class="hc-eyebrow">
        {#if trail.length}<button class="back" onclick={back}>‹ {t('Go back')}</button><span aria-hidden="true">·</span>{/if}
        <span class="level" class:core={node.level === 'core'}>{node.level === 'core' ? t('Core idea') : t('Supporting idea')}</span>
        {#if section}<span aria-hidden="true">·</span><span class="where">{t('Chapter {number}', { number: chapterNumber(node.section) })} · {section.title}</span>{/if}
      </p>
      <h3 class="hc-title">{node.name}</h3>
      {#if node.summary}<div class="hc-text summary prose" use:markdown={{ passage: false, language: locale.language, text: node.summary }}></div>{/if}
      <p class="status"><i class:on={concepts.taught(node)}></i>{concepts.taught(node) ? t('Taught') : t('Not taught yet')}</p>

      {#each [['Needs first', around.needs], ['Used by', around.leads], ['Confused with', around.confused]] as const as [label, list] (label)}
        {#if list.length}
          <div class="rel" class:confused={label === 'Confused with'}>
            <span class="label">{t(label)}</span>
            <span class="items">
              {#each list.slice(0, 4) as other (other.id)}
                <button onclick={() => go(other)}><i class:on={concepts.taught(other)}></i>{other.name}{#if chapterLabel(other)}<small>{chapterLabel(other)}</small>{/if}</button>
              {/each}
              {#if list.length > 4}<span class="more">{t('{count} more', { count: list.length - 4 })}</span>{/if}
            </span>
          </div>
        {/if}
      {/each}
    </div>
  </HoverCard>
{/if}

<style>
  /* The card's parts sit in one column with the card's own spacing. */
  .body {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.45rem;
  }

  .level {
    font-weight: 600;
  }

  .level.core {
    color: var(--accent);
  }

  .where {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .back {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .summary {
    font-family: var(--serif);
    font-size: var(--step-0);
    line-height: 1.55;
    color: var(--ink-soft);
  }

  .summary :global(p) {
    margin: 0;
  }

  .status {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    margin: 0;
    color: var(--pencil);
    font-size: 0.78rem;
  }

  i {
    flex: none;
    width: 0.5rem;
    height: 0.5rem;
    border: 1.5px solid var(--accent);
    border-radius: 50%;
  }

  i.on {
    background: var(--accent);
  }

  .rel {
    display: grid;
    grid-template-columns: 4.6rem minmax(0, 1fr);
    gap: 0.5rem;
    padding-top: 0.45rem;
    border-top: 1px solid var(--rule);
  }

  .rel + .rel {
    border-top: 0;
    padding-top: 0;
  }

  .label {
    padding-top: 0.15rem;
    color: var(--pencil);
    font-size: 0.75rem;
  }

  .items {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 0.4rem;
  }

  .items button {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.1rem 0.45rem;
    border: 1px solid var(--rule);
    border-radius: var(--radius-pill);
    background: var(--raised);
    color: var(--ink);
    font: inherit;
    cursor: pointer;
  }

  .items button:hover {
    border-color: var(--accent);
    color: var(--accent);
  }

  .confused .items button {
    border-style: dashed;
    border-color: color-mix(in oklab, var(--caution) 55%, var(--rule));
  }

  .items small {
    color: var(--pencil);
    font-size: 0.7rem;
  }

  .more {
    padding-top: 0.15rem;
    color: var(--pencil);
    font-size: 0.75rem;
  }
</style>
