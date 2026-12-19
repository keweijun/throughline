<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { learning } from '../lib/learning.svelte';
  import { hover, passagesAt } from '../lib/highlight';
  import HoverCard, { OPEN_DELAY } from './HoverCard.svelte';
  import { questionText } from '../lib/markdown';

  // A passage the learner asked about or highlighted answers the pointer: it darkens, the pointer becomes a hand, and
  // what it holds (the question, or the note) shows beside it. Clicking it is SelectionAsk's: a question opens its thread,
  // a highlight its toolbar.
  type Shown = { kind: 'asked' | 'mine'; ids: string[]; rect: DOMRect };
  let shown = $state<Shown | null>(null);
  // The passage darkens at once; what it holds shows after the same pause as every hover card.
  let ready = $state(false);
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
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
    const same = shown && shown.kind === hit.kind && shown.ids.join() === hit.ids.join();
    shown = { kind: hit.kind, ids: hit.ids, rect: hit.rect };
    if (!same && !ready) {
      clearTimeout(readyTimer);
      readyTimer = setTimeout(() => (ready = true), OPEN_DELAY);
    }
  }

  function leave() {
    clearTimeout(readyTimer);
    ready = false;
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
</script>

<svelte:document onpointermove={onPointerMove} onpointerdown={leave} />

{#if shown && ready && lines.length}
  <HoverCard anchor={shown.rect}>
    <p class="hc-label">{title}</p>
    {#each lines as line}<p class="hc-entry" use:questionText={line}></p>{/each}
  </HoverCard>
{/if}

<style>
  :global(html.over-passage .prose) {
    cursor: pointer;
  }
</style>
