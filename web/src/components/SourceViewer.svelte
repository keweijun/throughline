<script lang="ts">
  import { AskIcon, PageBookmarkIcon, PageUnbookmarkIcon } from '../lib/menu-icons';
  import Icon from './Icon.svelte';
  import { Bookmark, BookmarkCheck, Check, ChevronDown, ChevronLeft, ExternalLink, X } from 'lucide';
  import { courseUrl } from '../lib/api';
  import { t, diagnostic } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import { verification } from '../lib/format';
  import { annotationPassage, highlightAt } from '../lib/highlight';
  import { stageScroll } from '../lib/stage';
  import { contextMenu, type MenuSpec } from '../lib/menu.svelte';
  import PdfReader from './PdfReader.svelte';
  import MarkdownReader from './MarkdownReader.svelte';
  import CodexLink from './CodexLink.svelte';
  import SourceList from './SourceList.svelte';

  /** On the Overview's Sources tab the list stands beside the reader, so the reader never swaps to it. */
  let { page: inPage = false }: { page?: boolean } = $props();

  const s = $derived(app.source);
  const listed = $derived(!inPage && (app.sourceList || (!s && !app.sourceLoading)));
  // Why an unchecked location needs care, and the way to have it checked, unfold from its status.
  let details = $state(false);
  const v = $derived(verification(s?.verification));
  const page = $derived(s?.locator?.page);
  let shown = $state(1);
  $effect(() => {
    if (page) shown = page;
  });
  // The page the reader is on is what a reload opens again (lib/screen.ts).
  $effect(() => {
    app.sourcePage = s?.pdf_url && page ? shown : null;
  });
  const where = $derived(page ? t('Page {page}', { page }) : s?.locator?.line ? t('Line {line}', { line: s.locator.line }) : t('Exact location missing'));
  const course = $derived(app.libraryCourse);
  const label = $derived(s ? `${s.title}, ${page ? t('p. {page}', { page }) : t('line {line}', { line: s.locator?.line ?? '?' })}` : '');
  const mine = $derived(
    (app.state?.annotations ?? []).filter(
      (a) => a.kind !== 'bookmark' && a.source?.source_id === s?.source_id && a.source?.revision === s?.revision,
    ),
  );
  const pageRef = $derived(
    s
      ? s.pdf_url && page
        ? { source_id: s.source_id, revision: s.revision, unit_id: `page-${shown}`, page: shown, label: `${s.title}, ${t('p. {page}', { page: shown })}` }
        : { source_id: s.source_id, revision: s.revision, unit_id: s.unit_id, label }
      : null,
  );
  const concept = $derived(app.viewingId);
  const marked = $derived(!!(concept && pageRef && app.bookmark(concept, pageRef)));

  // A PDF page's menu (ADR 0031): bookmark it, or ask about it. Selected text and highlights have their own.
  function pageMenu(event: MouseEvent): MenuSpec | null {
    const number = Number((event.target as Element | null)?.closest<HTMLElement>('[data-page]')?.dataset.page);
    if (!s || !concept || !number || highlightAt(event.clientX, event.clientY)) return null;
    const where = `${s.title}, ${t('p. {page}', { page: number })}`;
    const ref = { source_id: s.source_id, revision: s.revision, unit_id: `page-${number}`, page: number, label: where };
    return {
      label: t('Page {page}', { page: number }),
      items: [
        { label: app.bookmark(concept, ref) ? t('Remove bookmark') : t('Bookmark page'), icon: app.bookmark(concept, ref) ? PageUnbookmarkIcon : PageBookmarkIcon, run: () => app.toggleBookmark(concept, ref) },
        {
          label: t('Ask about this page'),
          icon: AskIcon,
          run: () => {
            app.quote = { text: t('Page {page}', { page: number }), turnId: null, source: where, scrollY: stageScroll() };
            app.openPanel('questions');
            requestAnimationFrame(() => document.getElementById('question-input')?.focus());
          },
        },
      ],
    };
  }
</script>

<section class="source-view" aria-busy={app.sourceLoading}>
  {#if listed}
    <SourceList />
  {/if}
  <!-- The open document stays mounted behind the list, so returning keeps its page and zoom. -->
  <div class="reading" hidden={listed}>
  {#if app.sourceLoading && !s}
    <p class="panel-empty opening-line" aria-busy="true">{t("Opening the source…")}</p>
  {:else if s}
    {#if app.sourceLoading}<p class="switching chip" role="status">{t("Opening the source…")}</p>{/if}
    <!-- One line, so the document has the height: what it is, where, and whether it was checked. -->
    <header>
      <div class="headline" class:in-panel={!inPage}>
        {#if !inPage}
          <button class="btn btn-quiet btn-small btn-flush all" onclick={() => (app.sourceList = true)} title={t("All sources ({count})", { count: app.state?.sources.length ?? 0 })}>
            <Icon icon={ChevronLeft} size={16} />
            {t("All sources ({count})", { count: app.state?.sources.length ?? 0 })}
          </button>
        {/if}
        <h2 title={s.title}>{s.title}</h2>
        <!-- A PDF's toolbar says which page is open, and the cited page is marked on it. -->
        {#if !(s.pdf_url && page)}<span class="where">{where}</span>{/if}
        {#if s.verification !== 'verified'}
          <button class="chip chip-{v.tone} status" aria-expanded={details} onclick={() => (details = !details)}>
            {t(v.label)}
            <Icon icon={ChevronDown} size={16} />
          </button>
        {:else}
          <!-- Checked is the quiet, expected state; only a location that still needs care stands out. -->
          <span class="checked">
            <Icon icon={Check} size={16} />
            {t(v.label)}
          </span>
        {/if}
        {#if s.converted_from}<span class="chip" title={t("Converted so it can be shown here. The original is kept in the course.")}>{t("From {name}", { name: s.converted_from })}</span>{/if}
        {#if s.stale}<span class="chip chip-caution">{t("Older revision of this file")}</span>{/if}
        {#if !(s.pdf_url && page)}<span class="end">{@render tools()}</span>{/if}
        {#if inPage}
          <button class="btn btn-quiet btn-small btn-round close" onclick={() => (app.source = null)} aria-label={t("Close {title}", { title: s.title })} title={t("Close")}>
            <Icon icon={X} size={16} />
          </button>
        {/if}
      </div>
      {#if details && s.verification !== 'verified'}
        <div class="details">
          <p class="muted">{t("Not yet checked against the original. Compare formulas and figures with the page itself. Select text to ask about it.")}</p>
          {#if course}
            <p class="muted">
              <CodexLink prompt={t('$throughline review {location} (source {source}, unit {unit}) in the course {course}', { location: label, source: s.source_id, unit: s.unit_id, course: course.name })} origin={{ label, text: `source ${s.source_id}, unit ${s.unit_id} (${label})` }}>
                {t('Check this location in Studio')}
              </CodexLink>
            </p>
          {/if}
        </div>
      {/if}
    </header>

    {#if s.pdf_url && page}
      <!-- Keyed on the document, not the cited page, so citations into the same PDF keep its zoom and only scroll. -->
      {#key `${s.source_id}/${s.revision}`}
        <div class="pdf" use:contextMenu={pageMenu}>
        <PdfReader
          url={s.pdf_url.split('#')[0]}
          document="{s.source_id}/{s.revision}"

          {page}
          {label}
          bind:current={shown}
          pageImages={s.image_url && s.pages
            ? { count: s.pages, url: (n) => courseUrl(`/api/sources/${s.source_id}/${s.revision}/page-${n}?format=image`) }
            : null}
          highlights={mine.map((a) => ({ page: Number(a.source!.unit_id.replace('page-', '')), passage: annotationPassage(a) }))}
          {tools}
        />
        </div>
      {/key}
    {:else if s.document}
      {#key `${s.source_id}/${s.revision}/${s.unit_id}`}
        <MarkdownReader lines={s.document} target={s.unit_id} {label} highlights={mine.map(annotationPassage)} />
      {/key}
    {:else}
      <pre>{s.text || t("No text was extracted at this location.")}</pre>
    {/if}
    {#if s.render_message && !s.pdf_url}
      <p class="problem error-message">{diagnostic(s.render_message)}</p>
    {/if}
  {/if}
  </div>
</section>

<!-- The bookmark and the original sit with the PDF's own controls, or at the end of the header for a text. -->
{#snippet tools()}
  {#if s && concept && pageRef}
    <button
      class="btn btn-quiet btn-small btn-round icon bookmark"
      aria-pressed={marked}
      aria-label={marked ? t("Bookmarked") : page ? t("Bookmark page") : t("Bookmark line")}
      onclick={() => app.toggleBookmark(concept, pageRef)}
      title="{marked ? t('Bookmarked') : page ? t('Bookmark page') : t('Bookmark line')}. {t('Bookmarks are yours. The teacher does not see them.')}"
    >
      <Icon icon={marked ? BookmarkCheck : Bookmark} size={16} />
    </button>
  {/if}
  {#if s?.pdf_url}
    <a class="btn btn-quiet btn-small btn-round icon original" href={s.pdf_url} target="_blank" rel="noopener" aria-label={s.converted_from ? t("Open PDF ↗") : t("Open original ↗")} title={s.converted_from ? t("Open PDF ↗") : t("Open original ↗")}>
      <Icon icon={ExternalLink} size={16} />
    </a>
  {/if}
{/snippet}

<style>
  /* Only where a page's menu listens; the reader lays itself out as before. */
  .pdf {
    display: contents;
  }

  .source-view {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    flex: 1;
    min-height: 0;
  }

  .reading {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    flex: 1;
    min-height: 0;
  }

  .reading[hidden] {
    display: none;
  }

  .all {
    gap: 0.2rem;
  }

  header {
    display: grid;
    gap: 0.35rem;
  }

  .headline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.5rem;
    min-width: 0;
    font-size: var(--step--1);
    color: var(--ink-soft);
  }

  .headline > * {
    flex: none;
  }

  /* The chips wrap to a second row before the title shrinks; only a title longer than the whole line is cut, and the
     whole of it is in the tooltip. */
  .headline h2 {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .where {
    font-variant-numeric: tabular-nums;
  }

  .checked {
    display: inline-flex;
    align-items: center;
    gap: 0.2rem;
    color: var(--good);
  }

  .status {
    border: 0;
    font: inherit;
    font-size: var(--step--1);
    font-weight: 500;
    cursor: pointer;
  }

  .status :global(.lucide) {
    transition: transform var(--quick) var(--ease-out);
  }

  .status[aria-expanded='true'] :global(.lucide) {
    transform: rotate(180deg);
  }

  .end {
    display: flex;
    align-items: center;
    gap: 0.15rem;
    margin-left: auto;
  }

  .close {
    margin-left: auto;
  }

  .end + .close {
    margin-left: 0;
  }

  .details {
    display: grid;
    gap: 0.25rem;
  }

  .details p {
    margin: 0;
  }

  .switching {
    align-self: flex-start;
  }

  h2 {
    font-size: var(--step-0);
    font-weight: 600;
    color: var(--ink);
  }

  /* The side panel's own close button sits at the end of this line. */
  .headline.in-panel {
    padding-right: 2rem;
  }

  .bookmark[aria-pressed='true'] {
    color: var(--mine);
    font-weight: 600;
  }

  .muted {
    font-size: var(--step--1);
    color: var(--pencil);
  }

  pre {
    margin: 0;
    padding: 0.9rem 1rem;
    border-left: 3px solid var(--marker);
    background: var(--raised);
    font-family: var(--serif);
    font-size: var(--step-0);
    line-height: 1.7;
    white-space: pre-wrap;
  }
</style>
