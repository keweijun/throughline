<script lang="ts">
  import { locale, t } from '../lib/i18n.svelte';
  import { reader, type Ref, type SourceView } from '../lib/reader.svelte';
  import { markdown, mathSpans } from '../lib/markdown';
  import type { MessageKey } from '../lib/i18n.svelte';
  import HoverCard, { HoverTimer } from './HoverCard.svelte';
  import { site } from '../lib/base';

  /** A citation's page, shown when the learner points at the citation: the source, the page itself (or an
   * excerpt, for a text source) and whether it was checked against the original. Clicking the citation, or
   * the card, opens the reader; the card is only a larger target for the pointer, so the keyboard uses the citation. */
  const verification = (value: string | undefined): { label: MessageKey; tone: string } =>
    value === 'verified' ? { label: 'Checked', tone: 'good' } : { label: 'Not checked yet', tone: 'caution' };

  let view = $state<SourceView | null>(null);
  let failed = $state(false);
  let rect = $state<DOMRect | null>(null);
  let anchor: HTMLElement | null = null;
  const timer = new HoverTimer(() => (rect = null));

  const v = $derived(verification(view?.verification));
  // A PDF page is shown as the page itself, whether or not Codex has read it: an excerpt loses the layout of a slide, a
  // table or a figure. Text sources have no picture and are quoted, as is a page whose picture cannot be drawn.
  const image = $derived(view?.image_url ? site(view.image_url) : null);
  let imageLoaded = $state(false);
  let imageFailed = $state(false);
  $effect(() => {
    void image;
    imageLoaded = false;
    imageFailed = false;
  });
  const excerpt = $derived.by(() => {
    const text = (view?.text ?? '').replace(/\s+/g, ' ').trim();
    if (text.length <= 320) return text;
    // A limit inside a formula cuts before it instead, so its TeX is not left open and shown raw.
    for (const { from, tex } of mathSpans(text)) {
      const delimiter = text[from - 1] === '$' && text[from - 2] !== '$' ? 1 : 2;
      if (from - delimiter < 320 && from + tex.length + delimiter > 320) return text.slice(0, from - delimiter).trimEnd() + '…';
    }
    return text.slice(0, 320).replace(/\s\S*$/, '') + '…';
  });

  const citation = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('.citation[data-ref]') : null);

  function enter(event: Event) {
    // A drag that selects text across a citation is not pointing at it, and the card would get in its way.
    if (event instanceof PointerEvent && event.buttons) return;
    const button = citation(event.target);
    if (button) timer.enter(!!rect, () => void show(button), event.type === 'focusin');
  }

  function leave(event: Event) {
    if (citation(event.target)) timer.leave();
  }

  // The reader now shows the page, so the card has done its work.
  function click(event: Event) {
    if (citation(event.target)) timer.close();
  }

  function open() {
    anchor?.click();
    timer.close();
  }

  async function show(button: HTMLElement) {
    if (anchor === button && rect) return;
    anchor = button;
    rect = button.getBoundingClientRect();
    view = null;
    failed = false;
    try {
      const result = await reader.sourceView(JSON.parse(button.dataset.ref!) as Ref);
      if (anchor === button) view = result;
    } catch {
      if (anchor === button) failed = true;
    }
  }
</script>

<svelte:document onpointerover={enter} onpointerout={leave} onfocusin={enter} onfocusout={leave} onclick={click} onkeydown={(e) => e.key === 'Escape' && timer.close()} />
<svelte:window onscrollcapture={() => timer.close()} />

{#if rect}
  <HoverCard anchor={rect} size="wide" height={480} onclick={open} onpointerenter={() => timer.stay()} onpointerleave={() => timer.leave()}>
    {#if failed}
      <p class="hc-muted">{t("This source location could not be loaded.")}</p>
    {:else if !view}
      <p class="hc-muted">{t("Looking up the source…")}</p>
    {:else}
      <p class="hc-eyebrow head">
        <span class="hc-title title">{view.title}</span>
        <span class="where">{view.locator?.page ? t('p. {page}', { page: view.locator.page }) : t('line {line}', { line: view.locator?.line ?? '' })}</span>
      </p>
      {#if image && !imageFailed}
        <span class="page-picture" class:loading={!imageLoaded} style:--aspect={view.aspect ?? 0.7727}>
          <img src={image} alt={t('Page {page} of {title}', { page: view.locator?.page ?? '', title: view.title })} decoding="async" onload={() => (imageLoaded = true)} onerror={() => (imageFailed = true)} />
        </span>
      {:else if excerpt}<blockquote class="hc-quote prose" use:markdown={{ passage: false, language: locale.language, text: excerpt }}></blockquote>{:else}<p class="hc-muted">{t("No text was extracted at this location.")}</p>{/if}
      <p class="hc-foot foot">
        <span class="chip chip-{v.tone}">{t(v.label)}</span>
        <span>{t("Click to open in the reader")}</span>
      </p>
    {/if}
  </HoverCard>
{/if}

<style>
  .page-picture {
    display: block;
    aspect-ratio: var(--aspect);
    border: 1px solid var(--rule);
    border-radius: var(--radius-s);
    background: #fff;
    overflow: hidden;
  }

  /* As wide as the card, no taller than about half the window or than the room the card has beside the citation, less
     its source line and foot. */
  .page-picture {
    width: min(100%, calc(min(24rem, 50vh, var(--room) - 6.5rem) * var(--aspect)));
    margin-inline: auto;
  }

  .page-picture.loading {
    background: var(--ground);
  }

  .page-picture img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .loading img {
    opacity: 0;
  }

  .head {
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 0.75rem;
  }

  .title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--step--1);
  }

  .where {
    flex: none;
    font-variant-numeric: tabular-nums;
  }
</style>
