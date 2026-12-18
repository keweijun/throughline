<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { learning } from '../lib/learning.svelte';
  import { hover, passagesAt } from '../lib/highlight';

  // A passage the learner asked about or highlighted answers the pointer: it darkens, the pointer becomes a hand, and
  // what it holds (the question, or the note) shows beside it. Clicking it is SelectionAsk's: a question opens its thread,
  // a highlight its toolbar.
  type Shown = { kind: 'asked' | 'mine'; ids: string[]; rect: DOMRect };
  let shown = $state<Shown | null>(null);
  let frame = 0;
  let last: { x: number; y: number } | null = null;

  const noteOf = (id: string) => learning.annotations.find((a) => a.id === id)?.note?.trim() ?? '';
  const questionOf = (id: string) => learning.questions.find((q) => q.id === id)?.question ?? '';

  function look() {
    frame = 0;
    if (!last) return;
    const { x, y } = last;
    // A note's highlight first: a passage both highlighted and asked about opens its highlight's toolbar on click.
    const mine = passagesAt('mine', x, y);
    const asked = mine ? null : passagesAt('asked', x, y);
    const hit = mine ? { kind: 'mine' as const, ...mine } : asked ? { kind: 'asked' as const, ...asked } : null;
    if (!hit) return leave();
    hover(hit.kind, hit.ranges);
    document.documentElement.classList.add('over-passage');
    shown = { kind: hit.kind, ids: hit.ids, rect: hit.rect };
  }

  function leave() {
    if (!shown) return;
    hover(null);
    document.documentElement.classList.remove('over-passage');
    shown = null;
  }

  function onPointerMove(event: PointerEvent) {
    // Selecting text, or a touch, is not pointing at a passage.
    if (event.buttons || event.pointerType === 'touch') return leave();
    const on = event.target instanceof Element ? event.target : null;
    if (!on?.closest('.prose') || on.closest('a, button, .citation, .popover, dialog')) return leave();
    last = { x: event.clientX, y: event.clientY };
    if (!frame) frame = requestAnimationFrame(look);
  }

  // The lesson scrolls inside the stage, whose scroll events do not bubble: listen in the capture phase.
  $effect(() => {
    addEventListener('scroll', leave, true);
    return () => removeEventListener('scroll', leave, true);
  });

  // What the peek says: the note(s) on a highlight (nothing for a plain highlight), or the question(s) asked here.
  const lines = $derived(
    !shown ? [] : shown.kind === 'mine' ? shown.ids.map(noteOf).filter(Boolean) : shown.ids.map(questionOf).filter(Boolean),
  );
  const title = $derived(
    !shown
      ? ''
      : shown.kind === 'mine'
        ? lines.length > 1 ? t('{count} notes on this passage', { count: lines.length }) : t('Your note on this passage')
        : lines.length > 1 ? t('{count} questions about this passage', { count: lines.length }) : t('Your question about this passage'),
  );
  // Below the line hovered, or above it near the window's foot.
  const below = $derived(!shown || shown.rect.bottom + 160 < window.innerHeight);
</script>

<svelte:document onpointermove={onPointerMove} onpointerdown={leave} />

{#if shown && lines.length}
  <div
    class="passage-peek popover"
    class:below
    role="tooltip"
    style:left="{Math.max(8, Math.min(shown.rect.left, window.innerWidth - 336))}px"
    style:top={below ? `${shown.rect.bottom + 6}px` : undefined}
    style:bottom={below ? undefined : `${window.innerHeight - shown.rect.top + 6}px`}
  >
    <p class="title">{title}</p>
    {#each lines as line}<p class="text">{line}</p>{/each}
  </div>
{/if}

<style>
  .passage-peek {
    position: fixed;
    z-index: 40;
    display: grid;
    gap: 0.35rem;
    width: max-content;
    max-width: 20rem;
    padding: 0.55rem 0.7rem;
    font-family: var(--sans);
    font-size: var(--step--1);
    pointer-events: none;
    animation: enter-rise var(--quick) var(--ease-out);
  }

  .title {
    margin: 0;
    font-weight: 600;
    color: var(--pencil);
  }

  .text {
    margin: 0;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    overflow: hidden;
    color: var(--ink);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .text + .text {
    padding-top: 0.35rem;
    border-top: 1px solid var(--rule);
  }

  :global(html.over-passage .prose) {
    cursor: pointer;
  }
</style>
