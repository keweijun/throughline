<script lang="ts" module>
  /** How long the pointer rests on something before its card opens, and how long the card stays after it leaves, so
   * moving across the text stays quiet and the pointer can travel into the card. Focus opens a card at once. */
  export const OPEN_DELAY = 200;
  export const CLOSE_DELAY = 180;

  /**
   * Opening and closing on hover, shared by every hover card: `enter(key, open)` waits OPEN_DELAY before `open()`
   * unless the card is already showing (then it moves at once), `leave()` waits CLOSE_DELAY, `stay()` cancels a close
   * while the pointer is over the card, and `close()` closes now.
   */
  export class HoverTimer {
    #open: ReturnType<typeof setTimeout> | undefined;
    #close: ReturnType<typeof setTimeout> | undefined;
    readonly onClose: () => void;
    constructor(onClose: () => void) {
      this.onClose = onClose;
    }
    enter(showing: boolean, open: () => void, now = false) {
      clearTimeout(this.#close);
      clearTimeout(this.#open);
      if (showing || now) open();
      else this.#open = setTimeout(open, OPEN_DELAY);
    }
    leave() {
      clearTimeout(this.#open);
      clearTimeout(this.#close);
      this.#close = setTimeout(this.onClose, CLOSE_DELAY);
    }
    stay() {
      clearTimeout(this.#close);
    }
    close() {
      clearTimeout(this.#open);
      clearTimeout(this.#close);
      this.onClose();
    }
  }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte';
  import { pop } from '../lib/motion';

  /**
   * A card that opens over the page from something the learner points at: a citation's page, a concept, a note or a
   * question. One frame, one placement and one motion for all of them, so they read as one kind of thing. It sits
   * below the anchor, or above it near the window's foot, inside the window's edges. `height` is about how
   * tall the card can get, for choosing the side; `--room` is the height that side has, for content that can size itself
   * to it. `size` is `compact` (notes and questions, which only preview) or `wide` (cards with more to read or follow).
   * `interactive` cards keep the pointer (their links and buttons work, and moving into them keeps them open), and so do
   * cards with `onclick`, where a click anywhere does what a click on the anchor does; others let it pass through.
   */
  let {
    anchor,
    size = 'compact',
    height = 260,
    interactive = false,
    label,
    onclick,
    onpointerenter,
    onpointerleave,
    children,
  }: {
    anchor: DOMRect;
    size?: 'compact' | 'wide';
    height?: number;
    interactive?: boolean;
    label?: string;
    onclick?: () => void;
    onpointerenter?: () => void;
    onpointerleave?: () => void;
    children: Snippet;
  } = $props();

  const GAP = 8;
  const MARGIN = 12;
  const width = $derived(size === 'wide' ? 352 : 320);
  // Below unless the card would run past the window's foot and there is more room above.
  const above = $derived(anchor.bottom + height > window.innerHeight && anchor.top > window.innerHeight - anchor.bottom);
  const room = $derived((above ? anchor.top : window.innerHeight - anchor.bottom) - GAP - MARGIN);
  const left = $derived(Math.max(MARGIN, Math.min(anchor.left - 16, window.innerWidth - width - MARGIN)));
</script>

<div
  class="hover-card popover {size}"
  class:interactive={interactive || !!onclick}
  class:clickable={!!onclick}
  style:left="{left}px"
  style:top={above ? undefined : `${anchor.bottom + GAP}px`}
  style:bottom={above ? `${window.innerHeight - anchor.top + GAP}px` : undefined}
  style:--room="{room}px"
  role={interactive ? 'dialog' : 'tooltip'}
  aria-label={label}
  transition:pop={{ from: above ? 'below' : 'above' }}
  {onclick}
  {onpointerenter}
  {onpointerleave}
>
  {@render children()}
</div>

<style>
  .hover-card {
    position: fixed;
    z-index: 60;
    display: grid;
    /* A track sized by its content would widen to fit an unwrapped title and push everything past the card. */
    grid-template-columns: minmax(0, 1fr);
    gap: 0.45rem;
    width: min(var(--card-width), calc(100vw - 24px));
    padding: 0.7rem 0.85rem 0.75rem;
    font-family: var(--sans);
    font-size: var(--step--1);
    pointer-events: none;
  }

  .compact {
    --card-width: 20rem;
  }

  .wide {
    --card-width: 22rem;
  }

  .interactive {
    pointer-events: auto;
  }

  .clickable {
    cursor: pointer;
  }

  /* The parts every card is made of: an eyebrow line, a title, body text, a list of short entries, and a foot. */
  .hover-card :global(.hc-eyebrow) {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.3rem;
    margin: 0;
    color: var(--pencil);
    font-size: 0.78rem;
  }

  .hover-card :global(.hc-title) {
    margin: 0;
    color: var(--ink);
    font-weight: 600;
  }

  /* The line over a preview of what the learner wrote: "Your note on this passage". */
  .hover-card :global(.hc-label) {
    margin: 0;
    color: var(--pencil);
    font-weight: 600;
  }

  .hover-card :global(h3.hc-title) {
    font-family: var(--serif);
    font-size: 1.15rem;
    line-height: 1.25;
  }

  .hover-card :global(.hc-text) {
    margin: 0;
    color: var(--ink);
    overflow-wrap: anywhere;
  }

  /* An entry the learner wrote (a note, a question), clamped so a long one does not fill the screen. */
  .hover-card :global(.hc-entry) {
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

  .hover-card :global(.hc-entry + .hc-entry) {
    padding-top: 0.35rem;
    border-top: 1px solid var(--rule);
  }

  .hover-card :global(.hc-quote) {
    margin: 0;
    padding-left: 0.7rem;
    border-left: 3px solid var(--marker);
    font-family: var(--serif);
    font-size: var(--step-0);
    line-height: 1.55;
    color: var(--ink);
  }

  .hover-card :global(.hc-foot) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0;
    padding-top: 0.45rem;
    border-top: 1px solid var(--rule);
    color: var(--pencil);
  }

  .hover-card :global(.hc-muted) {
    margin: 0;
    color: var(--pencil);
  }
</style>
