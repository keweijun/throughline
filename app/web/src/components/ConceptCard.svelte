<script lang="ts">
  import { locale } from '../lib/i18n.svelte';
  import { concepts, type ConceptNode } from '../lib/concepts.svelte';
  import { course } from '../lib/course.svelte';
  import { live } from '../lib/live.svelte';
  import { markdown } from '../lib/markdown';
  import { pop } from '../lib/motion';

  /**
   * The card a concept link opens, as a citation's peek does for a page. Hover (or focus) a linked word to see
   * what the idea is in one sentence, whether it was taught and where, and what it rests on, what uses it and what it
   * is easily confused with. A neighbour opens in the same card, with Back, so the learner can follow a thread without
   * leaving the lesson. Click a link to pin the card; Escape or a click elsewhere closes it.
   */
  let id = $state<string | null>(null);
  let trail = $state<string[]>([]);
  let pinned = $state(false);
  let left = $state(0);
  let top = $state(0);
  let above = $state(false);
  let card: HTMLElement | undefined = $state();
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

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
  const zh = $derived(locale.language === 'zh-CN');
  const words = $derived(
    zh
      ? { core: '核心概念', supporting: '辅助概念', taught: '已讲过', notYet: '还没讲到', chapter: (n: number) => `第 ${n} 章`, needs: '先要懂', leads: '后面用到', confused: '易混淆', back: '返回', more: (n: number) => `另 ${n} 个` }
      : { core: 'Core idea', supporting: 'Supporting idea', taught: 'Taught', notYet: 'Not taught yet', chapter: (n: number) => `Chapter ${n}`, needs: 'Builds on', leads: 'Used by', confused: 'Confused with', back: 'Back', more: (n: number) => `${n} more` },
  );

  const linkOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('button.concept-link[data-concept]') : null);

  function place(anchor: HTMLElement) {
    const rect = anchor.getBoundingClientRect();
    above = rect.bottom + 300 > window.innerHeight;
    left = Math.max(12, Math.min(rect.left - 20, window.innerWidth - 372));
    top = above ? rect.top - 10 : rect.bottom + 10;
  }

  function open(anchor: HTMLElement, pin: boolean) {
    const next = anchor.dataset.concept!;
    if (!concepts.node(next)) return; // a concept the graph does not know (or no graph): the words stay plain text
    place(anchor);
    trail = [];
    id = next;
    pinned = pin;
  }

  function enter(event: Event) {
    const link = linkOf(event.target);
    if (link) {
      clearTimeout(hideTimer);
      clearTimeout(showTimer);
      if (pinned && id) return;
      showTimer = setTimeout(() => open(link, false), event.type === 'focusin' ? 0 : 260);
    } else if ((event.target as Element)?.closest?.('.concept-card')) clearTimeout(hideTimer);
  }

  function leave(event: Event) {
    if (pinned) return;
    if (!linkOf(event.target) && !(event.target as Element)?.closest?.('.concept-card')) return;
    clearTimeout(showTimer);
    hideTimer = setTimeout(() => (id = null), 220);
  }

  function click(event: MouseEvent) {
    const link = linkOf(event.target);
    if (link) {
      event.preventDefault();
      clearTimeout(showTimer);
      open(link, true);
      return;
    }
    // A click inside the card (a neighbour, Back) keeps it; the card may have redrawn under the click, so test the path.
    if (id && card && !event.composedPath().includes(card)) close();
  }

  function close() {
    id = null;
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
  const chapterLabel = (n: ConceptNode) => (node && chapterNumber(n.section) !== chapterNumber(node.section) ? words.chapter(chapterNumber(n.section)) : '');
</script>

<svelte:document onpointerover={enter} onpointerout={leave} onfocusin={enter} onfocusout={leave} onclick={click} onkeydown={(e) => e.key === 'Escape' && close()} />

{#if node && around}
  <div
    bind:this={card}
    class="concept-card popover"
    class:above
    class:pinned
    transition:pop={{ from: above ? 'above' : 'below' }}
    style:left="{left}px"
    style:top="{top}px"
    role="dialog"
    aria-label={node.name}
  >
    <p class="eyebrow">
      {#if trail.length}<button class="back" onclick={back}>‹ {words.back}</button><span aria-hidden="true">·</span>{/if}
      <span class="level" class:core={node.level === 'core'}>{node.level === 'core' ? words.core : words.supporting}</span>
      {#if section}<span aria-hidden="true">·</span><span class="where">{words.chapter(chapterNumber(node.section))} · {section.title}</span>{/if}
    </p>
    <h3>{node.name}</h3>
    {#if node.summary}<div class="summary prose" use:markdown={{ passage: false, language: locale.language, text: node.summary }}></div>{/if}
    <p class="status"><i class:on={concepts.taught(node)}></i>{concepts.taught(node) ? words.taught : words.notYet}</p>

    {#each [['needs', around.needs], ['leads', around.leads], ['confused', around.confused]] as const as [key, list] (key)}
      {#if list.length}
        <div class="rel" class:confused={key === 'confused'}>
          <span class="label">{words[key]}</span>
          <span class="items">
            {#each list.slice(0, 4) as other (other.id)}
              <button onclick={() => go(other)}><i class:on={concepts.taught(other)}></i>{other.name}{#if chapterLabel(other)}<small>{chapterLabel(other)}</small>{/if}</button>
            {/each}
            {#if list.length > 4}<span class="more">{words.more(list.length - 4)}</span>{/if}
          </span>
        </div>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .concept-card {
    position: fixed;
    z-index: 60;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.45rem;
    width: min(22rem, calc(100vw - 24px));
    padding: 0.85rem 0.95rem 0.9rem;
    font-size: var(--step--1);
  }

  .concept-card.above {
    transform: translateY(-100%);
  }

  .eyebrow {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.3rem;
    margin: 0;
    color: var(--pencil);
    font-size: 0.78rem;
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

  h3 {
    margin: 0;
    font-family: var(--serif);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1.25;
    color: var(--ink);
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
