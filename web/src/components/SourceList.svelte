<script lang="ts">
  import Icon from './Icon.svelte';
  import { ArrowLeft, Pencil } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import { app } from '../lib/store.svelte';
  import type { Ref } from '../lib/types';

  /** On the Course page the list sits under the page's own heading, with no reader to go back to. */
  let { page = false }: { page?: boolean } = $props();

  type Entry = {
    id: string;
    name: string;
    kind: string;
    original?: string;
    status: string;
    /** For a PDF: pages Codex has not read as images yet, and read pages whose readings list problems (ADR 0019). */
    unread: number | null;
    problems: number;
    sections: string[];
    target: Ref | null;
    notes: number;
  };

  const route = $derived(app.state?.curriculum.route ?? []);
  const coverage = $derived(app.state?.curriculum.coverage ?? []);
  // The sections that link to each document directly, read once rather than per document and section.
  const linkedSections = $derived.by(() => {
    const index = new Map<string, Set<string>>();
    for (const concept of app.state?.curriculum.concepts ?? []) {
      for (const ref of [...(concept.links ?? []), ...(concept.exercises ?? [])]) {
        const set = index.get(ref.source_id) ?? new Set<string>();
        set.add(concept.id);
        index.set(ref.source_id, set);
      }
    }
    return index;
  });

  // Every registered document, opened where the section being read uses it, otherwise at its beginning.
  const entries = $derived.by((): Entry[] =>
    (app.state?.sources ?? []).map((source) => {
      const units = coverage.filter((c) => c.source_id === source.id && c.revision === source.revision);
      // A section uses a document if the coverage ledger maps it there or the section links to it directly.
      const using = new Set(linkedSections.get(source.id));
      for (const unit of units) for (const id of unit.concept_ids ?? []) using.add(id);
      const sections = route.filter((id) => using.has(id));
      const name = source.path.split(/[\\/]/).pop() ?? source.path;
      const original = source.converted_from?.path.split(/[\\/]/).pop();
      const kind = name.toLowerCase().endsWith('.pdf') ? 'PDF' : name.includes('.') ? name.split('.').pop()!.toUpperCase() : 'TEXT';
      const link = app.concept(app.viewingId)?.links?.find((r) => r.source_id === source.id && r.revision === source.revision);
      const here = units.find((u) => u.concept_ids?.includes(app.viewingId ?? '')) ?? link ?? units[0];
      const unit = here?.unit_id ?? (kind === 'PDF' ? 'page-1' : 'line-1');
      return {
        id: source.id,
        name,
        kind,
        original,
        status: source.status,
        unread: source.pages === undefined ? null : source.pages - (source.pages_read ?? 0),
        problems: source.problem_pages ?? 0,
        sections,
        target: source.revision ? { source_id: source.id, revision: source.revision, unit_id: unit } : null,
        notes: (app.state?.annotations ?? []).filter((a) => a.source?.source_id === source.id).length,
      };
    }),
  );
  const here = $derived(entries.filter((e) => e.sections.includes(app.viewingId ?? '')));
  const chapter = $derived(app.chapterOf(app.viewingId));
  const inChapter = $derived(entries.filter((e) => !here.includes(e) && e.sections.some((id) => chapter?.concept_ids.includes(id))));
  const others = $derived(entries.filter((e) => !here.includes(e) && !inChapter.includes(e)));
</script>

<section class="source-list" aria-labelledby={page ? undefined : 'sources-title'} aria-label={page ? t("Sources") : undefined}>
  {#if !page}
    <header class="panel-head">
      <div class="panel-bar"><h2 id="sources-title">{t("Sources")}</h2></div>
    </header>
  {/if}
  {#if app.source && !page}
    <button class="btn btn-quiet btn-small btn-flush back" onclick={() => (app.sourceList = false)}><Icon icon={ArrowLeft} size={16} /> {t("Back to {title}", { title: app.source.title })}</button>
  {/if}
  {#if !entries.length}
    <p class="panel-empty">{t("No documents are registered in this course yet. Add files in Studio.")}</p>
  {/if}
  {#each [
    { title: t("Used in this section"), items: here },
    { title: t("Used elsewhere in this chapter"), items: inChapter },
    { title: here.length || inChapter.length ? t("Other sources") : '', items: others },
  ] as group}
    {#if group.items.length}
      {#if group.title}<h3>{group.title}</h3>{/if}
      <ul>
        {#each group.items as entry (entry.id)}
          <li>
            <button class="open card" disabled={!entry.target} aria-current={app.source?.source_id === entry.id ? 'true' : undefined} onclick={() => entry.target && app.openSource(entry.target)}>
              <span class="name">{entry.name}</span>
              <span class="meta">
                <span class="kind">{entry.kind}</span>
                {#if entry.original}<span>{t("From {name}", { name: entry.original })}</span>{/if}
                {#if entry.status === 'failed'}<span class="chip chip-danger">{t("Could not be read")}</span>
                {:else if entry.unread}
                  <span class="chip chip-caution" title={t("Codex reads every page before teaching from it. Ask it in Studio to read the rest.")}>
                    {entry.unread === 1 ? t("1 page not read yet") : t("{count} pages not read yet", { count: entry.unread })}
                  </span>
                {:else if entry.unread === null && entry.status === 'needs_review'}<span class="chip chip-caution">{t("Some pages not checked yet")}</span>{/if}
                {#if entry.problems}
                  <span class="chip chip-caution" title={t("Codex could not read part of these pages; the teacher checks them against the page.")}>
                    {entry.problems === 1 ? t("1 page partly unreadable") : t("{count} pages partly unreadable", { count: entry.problems })}
                  </span>
                {/if}
                {#if entry.sections.length}
                  <span>{entry.sections.length === 1 ? app.concept(entry.sections[0])?.title : t("{count} sections", { count: entry.sections.length })}</span>
                {:else}
                  <span>{t("Not used on the route")}</span>
                {/if}
                {#if entry.notes}<span class="mine"><Icon icon={Pencil} size={12} /> {entry.notes}</span>{/if}
              </span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  {/each}
</section>

<style>
  .source-list {
    display: grid;
    gap: 0.6rem;
    align-content: start;
    overflow: auto;
  }

  h3 {
    margin-top: 0.6rem;
    font-size: var(--step--1);
    font-weight: 600;
    color: var(--pencil);
  }

  .back {
    justify-self: start;
  }

  ul {
    display: grid;
    gap: 0.4rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .open {
    display: grid;
    gap: 0.2rem;
    width: 100%;
    padding: 0.55rem 0.7rem;
  }

  /* The document open in the reader beside the list. */
  .open[aria-current='true'] {
    border-color: var(--accent);
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .open:disabled {
    cursor: not-allowed;
    opacity: 0.7;
  }

  .name {
    font-size: var(--step-0);
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.2rem 0.6rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .kind {
    font-weight: 600;
    letter-spacing: 0.03em;
  }

  .mine {
    color: var(--mine);
    font-weight: 600;
  }
</style>
