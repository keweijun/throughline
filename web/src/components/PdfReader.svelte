<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import { onDestroy, onMount, tick, untrack, type Snippet } from 'svelte';
  import type { PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
  import { openPdf, pdfjs } from '../lib/pdf';
  import { mark, clear, type Passage } from '../lib/highlight';

  let {
    url,
    document: documentKey = url,
    page: target,
    label,
    highlights = [],
    pageImages = null,
    current = $bindable(target),
    tools,
  }: {
    url: string;
    /** Identifies the file whatever page the URL was asked for, so the loaded document is reused. */
    document?: string;
    page: number;
    label: string;
    highlights?: { page: number; passage: Passage }[];
    /** Pages rendered by the host, shown when the browser cannot open the PDF itself (one of 2 GB or more, say). */
    pageImages?: { count: number; url: (page: number) => string } | null;
    current?: number;
    /** What the reader around it offers for the document, such as a bookmark, at the toolbar's end. */
    tools?: Snippet;
  } = $props();

  let scroller: HTMLDivElement | undefined = $state();
  let doc = $state<PDFDocumentProxy | null>(null);
  let failed = $state(false);
  /** Showing the host's page images: no text layer, so no selecting or highlights. */
  let images = $state(false);
  let fit = $state(true);
  let zoom = $state(1);
  let base = $state({ width: 612, height: 792 });
  let pageInput = $state('1');
  let width = $state(0);

  const scale = $derived(fit && width ? Math.max(0.4, (width - 32) / base.width) : zoom);
  const count = $derived(doc ? doc.numPages : images ? pageImages!.count : 0);
  const pages = $derived(Array.from({ length: count }, (_, i) => i + 1));

  type Rendering = { scale: number; task?: RenderTask; page?: PDFPageProxy };
  const rendered = new Map<number, Rendering>();
  const elements = new Map<number, HTMLElement>();
  // Highlight keys are global, so each reader uses its own and remembers which it painted.
  const prefix = `pdf-${Math.random().toString(36).slice(2)}-`;
  const marked = new Set<number>();
  let observer: IntersectionObserver | null = null;
  let release: IntersectionObserver | null = null;
  let resize: ResizeObserver | null = null;
  let ready = $state(false);

  // Pages are drawn as they come near the viewport and freed again once far away, so a long PDF does not keep a
  // canvas for every page it has shown. Approaching a freed page draws it again.
  const NEAR = 600;
  const FAR = 2400;

  onMount(async () => {
    try {
      const opened = await openPdf(url, documentKey);
      const first = await opened.getPage(1);
      const viewport = first.getViewport({ scale: 1 });
      base = { width: viewport.width, height: viewport.height };
      doc = opened;
    } catch {
      if (!pageImages) {
        failed = true;
        return;
      }
      // The browser holds a PDF in one buffer, which it refuses past about 2 GB; the host can still render its pages.
      images = true;
      const probe = new Image();
      probe.src = pageImages.url(target);
      try {
        await probe.decode();
        base = { width: 612, height: (612 * probe.naturalHeight) / probe.naturalWidth }; // the shape; points are unknown
      } catch {
        failed = true; // the host cannot render it either
        images = false;
        return;
      }
    }
    await tick();
    if (!scroller) return; // unmounted while loading
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) void draw(Number((entry.target as HTMLElement).dataset.page));
      },
      { root: scroller, rootMargin: `${NEAR}px 0px` },
    );
    release = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (!entry.isIntersecting) free(Number((entry.target as HTMLElement).dataset.page));
      },
      { root: scroller, rootMargin: `${FAR}px 0px` },
    );
    for (const element of elements.values()) {
      observer.observe(element);
      release.observe(element);
    }
    width = scroller.clientWidth;
    // A hidden reader (another panel view, the panel closed) measures nothing; it keeps the width it was shown at, and
    // lands on a page it was sent to meanwhile once it is shown.
    resize = new ResizeObserver(() => {
      if (!scroller!.clientWidth) return;
      width = scroller!.clientWidth;
      if (waiting === null) return;
      const page = waiting;
      waiting = null;
      void tick().then(() => go(page, 'instant'));
    });
    resize.observe(scroller);
    await tick();
    ready = true;
  });

  // Open at the cited page, and follow later citations into the same document without rebuilding the reader. A hidden
  // reader has no layout to scroll, so it waits to be shown (a document opened on the Overview while Learn's panel
  // holds its own reader of it, say).
  let landed = false;
  let waiting: number | null = null;
  $effect(() => {
    const page = target;
    if (!ready) return;
    untrack(() => {
      if (!scroller!.clientHeight) {
        waiting = current = page;
        pageInput = String(page);
        return;
      }
      go(page, landed ? 'smooth' : 'instant');
      landed = true;
    });
  });

  function markPage(number: number) {
    const text = elements.get(number)?.querySelector<HTMLElement>('.textLayer');
    if (!text) return;
    const passages = highlights.filter((h) => h.page === number).map((h) => h.passage);
    mark('mine', prefix + number, text, passages, { loose: true });
    marked.add(number);
  }

  function unmark(number: number) {
    if (marked.delete(number)) clear('mine', prefix + number);
  }

  $effect(() => {
    void highlights;
    for (const number of rendered.keys()) markPage(number);
  });

  onDestroy(() => {
    // Page elements may already be gone here, so clear what was painted rather than what is on screen.
    for (const number of [...marked]) unmark(number);
    observer?.disconnect();
    release?.disconnect();
    resize?.disconnect();
    for (const r of rendered.values()) {
      r.task?.cancel();
      r.page?.cleanup();
    }
    rendered.clear();
  });

  /** Drops a page's canvas and text layer; its element keeps its size so scrolling does not jump. */
  function free(number: number) {
    const r = rendered.get(number);
    if (!r) return;
    rendered.delete(number);
    r.task?.cancel();
    unmark(number);
    const layers = elements.get(number)?.querySelector('.layers');
    const canvas = layers?.querySelector('canvas');
    // Shrinking the canvas releases its backing memory straight away instead of at garbage collection.
    if (canvas) canvas.width = canvas.height = 0;
    layers?.replaceChildren();
    r.page?.cleanup();
  }

  // A new scale (the panel resized in Fit width, or a zoom) changes every page's height, so the same scroll offset would
  // land elsewhere in the document. Where the view is, as a page and a share of the way down it, is taken before the
  // pages are resized and restored after, so the reader stays on the same line; the browser's own anchoring is off.
  let shownScale = 0;
  let place: { page: number; within: number; across: number } | null = null;
  $effect.pre(() => {
    const s = scale;
    untrack(() => {
      if (shownScale && s !== shownScale && scroller?.clientHeight && jumping === null) place = where(scroller);
      shownScale = s;
    });
  });

  // Once the view is back in place, the pages near it are drawn at the new scale and the others freed. Every page near
  // the view is drawn here rather than left to the observer, which only reports a page that newly comes near, so a page
  // that stays in view through a zoom would otherwise stay blank. Page images just stretch.
  $effect(() => {
    const s = scale;
    untrack(() => {
      const to = place;
      place = null;
      const element = to && elements.get(to.page);
      if (element && scroller) {
        scroller.scrollTop = element.offsetTop + to.within * element.offsetHeight;
        scroller.scrollLeft = to.across * scroller.scrollWidth - scroller.clientWidth / 2;
      }
      if (images || !scroller) return;
      for (const number of pages) {
        const page = elements.get(number);
        const r = rendered.get(number);
        if (!page || r?.scale === s) continue;
        if (visible(page)) {
          if (r) {
            r.task?.cancel();
            rendered.delete(number); // the old canvas stays, stretched, until the new one replaces it
          }
          void draw(number);
        } else if (r) free(number);
      }
    });
  });

  function where(node: HTMLElement) {
    const across = (node.scrollLeft + node.clientWidth / 2) / node.scrollWidth;
    for (const number of pages) {
      const element = elements.get(number);
      if (element && element.offsetTop + element.offsetHeight > node.scrollTop) {
        return { page: number, within: (node.scrollTop - element.offsetTop) / element.offsetHeight, across };
      }
    }
    return null;
  }

  function visible(element: HTMLElement) {
    if (!scroller!.clientHeight) return false; // hidden: every box measures zero
    const box = element.getBoundingClientRect();
    const view = scroller!.getBoundingClientRect();
    return box.bottom > view.top - NEAR && box.top < view.bottom + NEAR;
  }

  function register(node: HTMLElement, number: number) {
    elements.set(number, node);
    observer?.observe(node);
    release?.observe(node);
    return { destroy: () => elements.delete(number) };
  }

  async function draw(number: number) {
    if (!(doc || images) || rendered.has(number)) return;
    const s = scale;
    const entry: Rendering = { scale: s };
    rendered.set(number, entry);
    const element = elements.get(number);
    if (!element) return;
    if (!doc) {
      // The host renders each image, one at a time: skip pages only passed on the way to another.
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (rendered.get(number) !== entry) return;
      if (!visible(element)) {
        rendered.delete(number); // coming near again draws it
        return;
      }
      const image = document.createElement('img');
      image.alt = '';
      image.src = pageImages!.url(number);
      element.querySelector('.layers')!.replaceChildren(image);
      return;
    }
    const pdf = await pdfjs();
    const page = await doc.getPage(number);
    if (rendered.get(number) !== entry) return; // freed or rescaled meanwhile
    entry.page = page;
    const viewport: PageViewport = page.getViewport({ scale: s });
    const ratio = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    const text = document.createElement('div');
    text.className = 'textLayer';
    entry.task = page.render({
      canvas,
      canvasContext: canvas.getContext('2d')!,
      viewport,
      transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
    });
    try {
      await entry.task.promise;
    } catch {
      canvas.width = canvas.height = 0;
      return; // cancelled by a newer scale, or freed
    }
    if (rendered.get(number) !== entry) {
      canvas.width = canvas.height = 0;
      return;
    }
    element.style.width = `${viewport.width}px`;
    element.style.height = `${viewport.height}px`;
    element.style.setProperty('--total-scale-factor', String(s));
    const old = element.querySelector('.layers canvas');
    if (old instanceof HTMLCanvasElement) old.width = old.height = 0;
    element.querySelector('.layers')!.replaceChildren(canvas, text);
    await new pdf.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport }).render();
    if (rendered.get(number) === entry) markPage(number);
  }

  // A jump to a page owns the position until its scroll ends: intermediate positions are not the current page, and pages
  // that change size while drawing can stop a smooth scroll short, so the landing is checked and corrected.
  let jumping: number | null = null;
  let settle: ReturnType<typeof setTimeout> | undefined;

  function land() {
    clearTimeout(settle);
    const n = jumping;
    jumping = null;
    const element = n === null ? undefined : elements.get(n);
    if (element && scroller && Math.abs(scroller.scrollTop - (element.offsetTop - 12)) > 2) {
      scroller.scrollTo({ top: element.offsetTop - 12, behavior: 'instant' });
    }
    if (n !== null) {
      current = n;
      pageInput = String(n);
      hold(n);
    }
  }

  // The page a jump landed on stays current until the view moves, even one near the end that cannot reach the top.
  let held: { page: number; top: number } | null = null;

  function hold(page: number) {
    if (scroller) held = { page, top: scroller.scrollTop };
  }

  /** Where in the view the page being read is taken from, as a share of its height: a third of the way down, moving to
   *  the top edge over the first stretch of the document and to the bottom edge over the last, so that the first and
   *  last pages, which cannot scroll past that line, still become the current page. */
  function readingLine(node: HTMLElement) {
    const end = node.scrollHeight - node.clientHeight;
    if (end <= 0) return 0;
    const stretch = Math.min(node.clientHeight, end / 2);
    const top = node.scrollTop;
    if (top < stretch) return (top / stretch) / 3;
    if (end - top < stretch) return 1 - ((end - top) / stretch) * (2 / 3);
    return 1 / 3;
  }

  function onScroll() {
    if (!scroller) return;
    if (jumping !== null) {
      // Some browsers have no scrollend event; settle once scrolling pauses.
      clearTimeout(settle);
      settle = setTimeout(land, 150);
      return;
    }
    if (held && Math.abs(scroller.scrollTop - held.top) <= 2) return;
    held = null;
    const line = scroller.getBoundingClientRect().top + scroller.clientHeight * readingLine(scroller) - 1;
    // The last page starting above the line; a gap between pages belongs to the page above it.
    let reading: number | null = null;
    for (const number of pages) {
      const element = elements.get(number);
      if (!element || element.getBoundingClientRect().top > line) break;
      reading = number;
    }
    if (reading !== null && reading !== current) {
      current = reading;
      pageInput = String(reading);
    }
  }

  function go(number: number, behavior: ScrollBehavior = 'smooth') {
    if (!count) return;
    if (!Number.isInteger(number)) {
      pageInput = String(current); // not a page number: show where the reader is again
      return;
    }
    const n = Math.min(Math.max(1, number), count);
    const element = elements.get(n);
    if (!element || !scroller) return;
    current = n;
    pageInput = String(n);
    if (Math.abs(scroller.scrollTop - (element.offsetTop - 12)) <= 2) return hold(n);
    jumping = n;
    scroller.scrollTo({ top: element.offsetTop - 12, behavior });
    clearTimeout(settle);
    settle = setTimeout(land, behavior === 'smooth' ? 1000 : 150);
  }

  function setZoom(value: number) {
    zoom = Math.min(Math.max(value, 0.5), 3);
    fit = false;
  }

  function fitWidth() {
    fit = true;
  }
</script>

<div class="reader">
  <!-- Two clusters: where you are in the document on the left, how it is shown and what you can do with it on the right.
       A narrower panel tightens them, and the narrowest gives the zoom a row of its own. -->
  <div class="toolbar" role="toolbar" aria-label={t("PDF reader")}>
    <div class="group nav">
      <button class="btn btn-quiet btn-small step" onclick={() => go(current - 1)} disabled={current <= 1} aria-label={t("Previous page")}>‹</button>
      <form class="page" onsubmit={(e) => (e.preventDefault(), go(/^\s*\d+\s*$/.test(pageInput) ? Number(pageInput) : NaN))}>
        <input type="text" aria-label={t("Page number")} inputmode="numeric" pattern="[0-9]*" bind:value={pageInput} onblur={() => (pageInput = String(current))} />
        <span class="of">{t("of {count}", { count: count || '…' })}</span>
        <span class="of-short" aria-hidden="true">/ {count || '…'}</span>
      </form>
      <button class="btn btn-quiet btn-small step" onclick={() => go(current + 1)} disabled={current >= count} aria-label={t("Next page")}>›</button>
      {#if current !== target}
        <!-- Short, so it fits beside the page controls in a narrow panel; the tooltip and its name say what it does. -->
        <button class="btn btn-quiet btn-small cited-jump" onclick={() => go(target)} aria-label={t("Back to cited page")} title={t("Back to cited page")}>
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M8 4.5L4 8.5l4 4M4.5 8.5h7a4.5 4.5 0 010 9H9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
          {t("p. {page}", { page: target })}
        </button>
      {/if}
    </div>
    <div class="group view">
      <button class="btn btn-quiet btn-small step" onclick={() => setZoom(scale - 0.15)} aria-label={t("Zoom out")}>−</button>
      <span class="zoom">{Math.round(scale * 100)}%</span>
      <button class="btn btn-quiet btn-small step" onclick={() => setZoom(scale + 0.15)} aria-label={t("Zoom in")}>+</button>
      <button class="btn btn-quiet btn-small icon fit" aria-pressed={fit} onclick={fitWidth} aria-label={t("Fit width")} title={t("Fit width")}>
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M2.5 4v12M17.5 4v12M5.5 10h9M8 7.5L5.5 10 8 12.5M12 7.5l2.5 2.5-2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
      </button>
    </div>
    {#if tools}<div class="group tools">{@render tools()}</div>{/if}
  </div>

  <!-- Focusable so the pages can be scrolled with the keyboard. -->
  <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
  <div class="pages" bind:this={scroller} onscroll={onScroll} onscrollend={() => jumping !== null && land()} data-source-label={label} tabindex="0" role="region" aria-label={label}>

    {#if failed}
      <p class="problem">{t("This PDF could not be displayed here. Open the original instead.")}</p>
    {:else if images}
      <p class="note">{t("The browser cannot open this PDF itself, usually because it is very large, so its pages are shown as pictures. Their text cannot be selected.")}</p>
    {/if}
    {#each pages as number (number)}
      <section
        class="pdf-page"
        class:cited={number === target}
        data-page={number}
        data-unit="page-{number}"
        aria-label={t("Page {page}", { page: number })}
        style:width="{base.width * scale}px"
        style:height="{base.height * scale}px"
        use:register={number}
      >
        <div class="layers"></div>
        {#if number === target}<span class="cited-tag">{t("Cited page")}</span>{/if}
      </section>
    {/each}
  </div>
</div>

<style>
  .reader {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    overflow: hidden;
    background: color-mix(in srgb, var(--ground) 70%, var(--rule));
    container: pdf-reader / inline-size;
  }

  .toolbar {
    display: flex;
    align-items: center;
    gap: 0.25rem 0.75rem;
    padding: 0.3rem 0.5rem;
    border-bottom: 1px solid var(--rule);
    background: var(--sheet);
    font-size: var(--step--1);
    color: var(--ink-soft);
  }

  .group {
    display: flex;
    align-items: center;
    gap: 0.15rem;
  }

  .view {
    margin-left: auto;
  }

  /* The arrows and the zoom steps are single characters: square buttons, so their hover wash is not a wide bar. */
  .step {
    min-width: 1.85rem;
    padding-inline: 0;
    font-size: var(--step-0);
  }

  .page {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .page input {
    width: 2.75rem;
    min-height: 1.85rem;
    padding: 0.1rem 0.25rem;
    border-color: var(--rule);
    text-align: center;
    font-size: var(--step--1);
    line-height: 1.2;
  }

  .page input:hover:not(:focus) {
    border-color: var(--rule-strong);
  }

  .of-short {
    display: none;
  }

  .zoom {
    min-width: 2.75rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .icon {
    padding: 0.25rem 0.35rem;
  }

  .cited-jump {
    gap: 0.25rem;
    margin-left: 0.35rem;
    padding-inline: 0.45rem;
    font-variant-numeric: tabular-nums;
  }

  /* What the reader around it adds, the bookmark and the original, set apart from the view controls. */
  .tools {
    margin-left: -0.4rem;
    padding-left: 0.5rem;
    border-left: 1px solid var(--rule);
  }

  /* A narrower panel: the same row, tighter. */
  @container pdf-reader (max-width: 500px) {
    .toolbar {
      gap: 0.25rem 0.5rem;
      padding-inline: 0.35rem;
    }

    .group {
      gap: 0;
    }

    .step {
      min-width: 1.6rem;
    }

    .page {
      gap: 0.25rem;
    }

    .page input {
      width: 2.4rem;
    }

    .of {
      display: none;
    }

    .of-short {
      display: inline;
    }

    .zoom {
      min-width: 2.5rem;
    }

    .cited-jump {
      margin-left: 0.15rem;
    }

    .tools {
      margin-left: -0.25rem;
      padding-left: 0.35rem;
    }
  }

  /* The narrowest panel: where you are and the tools on the first row, the zoom on a row of its own below. */
  @container pdf-reader (max-width: 420px) {
    .toolbar {
      display: grid;
      grid-template-columns: 1fr auto;
      grid-template-areas: 'nav tools' 'view view';
    }

    .nav {
      grid-area: nav;
    }

    .tools {
      grid-area: tools;
      margin-left: 0;
      padding-left: 0;
      border-left: 0;
    }

    .view {
      grid-area: view;
      margin-left: 0;
      padding-top: 0.25rem;
      border-top: 1px solid var(--rule);
    }
  }

  .pages {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 1rem;
    display: flex;
    flex-direction: column;
    align-items: safe center;
    gap: 1rem;
    outline: none;
    overflow-anchor: none;
  }

  .pdf-page {
    position: relative;
    flex: none;
    background: white;
    box-shadow: 0 1px 3px rgb(0 0 0 / 0.12), 0 6px 18px rgb(0 0 0 / 0.08);
    --scale-round-x: 1px;
    --scale-round-y: 1px;
  }

  .pdf-page.cited {
    outline: 3px solid var(--marker);
    outline-offset: 3px;
  }

  .cited-tag {
    position: absolute;
    top: -0.7rem;
    right: 0.6rem;
    padding: 0 0.45rem;
    border-radius: var(--radius-s);
    background: var(--marker);
    color: #2a2208;
    font-size: var(--step--2);
    font-weight: 600;
    line-height: 1.4rem;
  }

  .layers :global(canvas),
  .layers :global(img) {
    display: block;
    width: 100%;
    height: 100%;
  }

  :global([data-theme='dark']) .layers :global(:is(canvas, img)) {
    filter: brightness(0.88) contrast(1.05);
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme='light'])) .layers :global(:is(canvas, img)) {
      filter: brightness(0.88) contrast(1.05);
    }
  }

  .problem {
    color: var(--danger);
    font-size: var(--step-0);
  }

  .note {
    flex: none;
    max-width: 40rem;
    margin: 0;
    color: var(--ink-soft);
    font-size: var(--step--1);
  }

  /* pdf.js text layer: transparent text positioned over the canvas so it can be selected. */
  .layers :global(.textLayer) {
    position: absolute;
    inset: 0;
    overflow: clip;
    line-height: 1;
    text-align: initial;
    transform-origin: 0 0;
    forced-color-adjust: none;
    --min-font-size: 1;
    --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
    --min-font-size-inv: calc(1 / var(--min-font-size));
  }

  .layers :global(.textLayer :is(span, br)) {
    position: absolute;
    color: transparent;
    white-space: pre;
    cursor: text;
    transform-origin: 0% 0%;
  }

  .layers :global(.textLayer > :not(.markedContent)),
  .layers :global(.textLayer .markedContent span:not(.markedContent)) {
    --font-height: 0;
    --scale-x: 1;
    --rotate: 0deg;
    font-size: calc(var(--text-scale-factor) * var(--font-height));
    transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv));
  }

  .layers :global(.textLayer .markedContent) {
    display: contents;
  }

  .layers :global(.textLayer ::selection) {
    background: rgb(240 210 92 / 0.55);
  }
</style>
