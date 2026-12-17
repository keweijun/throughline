<script lang="ts">
  import Icon from './Icon.svelte';
  import { ArrowLeft, Pencil } from 'lucide';
  import { t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { reader, type Ref } from '../lib/reader.svelte';
  import { live } from '../lib/live.svelte';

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

  // Which sections use each document and where, from the server: the coverage ledger and the sections' links are not
  // part of the live copy. Asked again when the plan or the sources change.
  type Uses = Record<string, { sections: string[]; at: Record<string, string>; first: string | null }>;
  let uses = $state<Uses>({});
  const planVersion = $derived(JSON.stringify([reader.planVersion, reader.sources.map((s) => [s.id, s.revision])]));
  $effect(() => {
    void planVersion;
    let current = true;
    fetch(reader.url('/sources'))
      .then((r) => r.json())
      .then((data: { sources: Uses }) => current && (uses = data.sources))
      .catch(() => {});
    return () => (current = false);
  });

  // Every registered document, opened where the section being read uses it, otherwise at its beginning.
  const entries = $derived.by((): Entry[] =>
    reader.sources
      .slice()
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((source) => {
        const use = uses[source.id];
        const sections = use?.sections ?? [];
        const name = source.path.split(/[\\/]/).pop() ?? source.path;
        const original = source.converted_from?.path.split(/[\\/]/).pop();
        const kind = name.toLowerCase().endsWith('.pdf') ? 'PDF' : name.includes('.') ? name.split('.').pop()!.toUpperCase() : 'TEXT';
        const unit = use?.at[app.viewingId ?? ''] ?? use?.first ?? (kind === 'PDF' ? 'page-1' : 'line-1');
        const revision = reader.revision(source.id, source.revision);
        const pdf = !!revision && revision.path.toLowerCase().endsWith('.pdf');
        return {
          id: source.id,
          name,
          kind,
          original,
          status: source.status,
          unread: pdf ? revision!.pages - revision!.pages_read : null,
          problems: pdf ? revision!.problem_pages : 0,
          sections,
          target: source.revision ? { source_id: source.id, revision: source.revision, unit_id: unit } : null,
          notes: [...live.rows('annotations').values()].filter((a) => (a.source as Ref | null)?.source_id === source.id).length,
        };
      }),
  );
  const here = $derived(entries.filter((e) => e.sections.includes(app.viewingId ?? '')));
  const chapter = $derived(app.chapterOf(app.viewingId));
  const inChapter = $derived(entries.filter((e) => !here.includes(e) && e.sections.some((id) => chapter?.section_ids.includes(id))));
  const others = $derived(entries.filter((e) => !here.includes(e) && !inChapter.includes(e)));
</script>

<section class="source-list" aria-labelledby={page ? undefined : 'sources-title'} aria-label={page ? t("Sources") : undefined}>
  {#if !page}
    <header class="panel-head">
      <div class="panel-bar"><h2 id="sources-title">{t("Sources")}</h2></div>
    </header>
  {/if}
  {#if reader.source && !page}
    <button class="btn btn-quiet btn-small btn-flush back" onclick={() => (reader.sourceList = false)}><Icon icon={ArrowLeft} size={16} /> {t("Back to {title}", { title: reader.source.title })}</button>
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
            <button class="open card" disabled={!entry.target} aria-current={reader.source?.source_id === entry.id ? 'true' : undefined} onclick={() => entry.target && reader.openSource(entry.target)}>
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
                  <span>{entry.sections.length === 1 ? app.section(entry.sections[0])?.title : t("{count} sections", { count: entry.sections.length })}</span>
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
