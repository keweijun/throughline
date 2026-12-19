<script lang="ts">
  import { locale, t } from '../lib/i18n.svelte';
  import { reader, type Ref, type SourceView } from '../lib/reader.svelte';
  import { markdown, mathSpans } from '../lib/markdown';
  import type { MessageKey } from '../lib/i18n.svelte';
  import HoverCard, { HoverTimer } from './HoverCard.svelte';
  import { site } from '../lib/base';

  /** A citation's page, shown when the learner points at the citation: the source, the page, an excerpt and whether
   * the page was checked against the original. Clicking the citation opens the reader. */
  const verification = (value: string | undefined): { label: MessageKey; tone: string } =>
    value === 'verified' ? { label: 'Checked', tone: 'good' } : { label: 'Not checked yet', tone: 'caution' };

  let view = $state<SourceView | null>(null);
  let failed = $state(false);
  let rect = $state<DOMRect | null>(null);
  let anchor: HTMLElement | null = null;
  const timer = new HoverTimer(() => (rect = null));

  const v = $derived(verification(view?.verification));
  // A page with little text (a slide, a figure, a table) is better seen than quoted: its picture leads the card.
  const pictured = $derived(!!view?.image_url && (view.text ?? '').replace(/\s+/g, ' ').trim().length < 160);
  const image = $derived(view?.image_url ? site(view.image_url) : null);
  let imageLoaded = $state(false);
  $effect(() => {
    void image;
    imageLoaded = false;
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
    const button = citation(event.target);
    if (button) timer.enter(!!rect, () => void show(button), event.type === 'focusin');
  }

  function leave(event: Event) {
    if (citation(event.target)) timer.leave();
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

<svelte:document onpointerover={enter} onpointerout={leave} onfocusin={enter} onfocusout={leave} onkeydown={(e) => e.key === 'Escape' && timer.close()} />
<svelte:window onscrollcapture={() => timer.close()} />

{#if rect}
  <HoverCard anchor={rect} size="wide">
    {#if failed}
      <p class="hc-muted">{t("This source location could not be loaded.")}</p>
    {:else if !view}
      <p class="hc-muted">{t("Looking up the source…")}</p>
    {:else}
      <div class="top" class:with-thumb={image && !pictured}>
        <p class="hc-eyebrow head">
          <span class="hc-title title">{view.title}</span>
          <span class="where">{view.locator?.page ? t('p. {page}', { page: view.locator.page }) : t('line {line}', { line: view.locator?.line ?? '' })}</span>
        </p>
        {#if image && !pictured}
          <span class="thumb" class:loading={!imageLoaded} style:--aspect={view.aspect ?? 0.7727}>
            <img src={image} alt="" decoding="async" onload={() => (imageLoaded = true)} />
          </span>
        {/if}
      </div>
      {#if image && pictured}
        <span class="page-picture" class:loading={!imageLoaded} style:--aspect={view.aspect ?? 0.7727}>
          <img src={image} alt={t('Page {page} of {title}', { page: view.locator?.page ?? '', title: view.title })} decoding="async" onload={() => (imageLoaded = true)} />
        </span>
      {/if}
      {#if excerpt}<blockquote class="hc-quote prose" use:markdown={{ passage: false, language: locale.language, text: excerpt }}></blockquote>{:else if !pictured}<p class="hc-muted">{t("No text was extracted at this location.")}</p>{/if}
      <p class="hc-foot foot">
        <span class="chip chip-{v.tone}">{t(v.label)}</span>
        <span>{t("Click to open in the reader")}</span>
      </p>
    {/if}
  </HoverCard>
{/if}

<style>
  /* The source line, and a thumbnail of the page beside it when the excerpt leads. */
  .top {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.6rem;
  }

  .top.with-thumb {
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
  }

  .thumb,
  .page-picture {
    display: block;
    aspect-ratio: var(--aspect);
    border: 1px solid var(--rule);
    border-radius: var(--radius-s);
    background: #fff;
    overflow: hidden;
  }

  .thumb {
    width: 3.4rem;
  }

  /* A page with little text: its picture as wide as the card, no taller than about a third of the window. */
  .page-picture {
    width: min(100%, calc(18rem * var(--aspect)));
    margin-inline: auto;
  }

  .thumb.loading,
  .page-picture.loading {
    background: var(--ground);
  }

  .thumb img,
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
