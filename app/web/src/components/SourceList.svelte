<script lang="ts">
  import Icon from './Icon.svelte';
  import { ArrowLeft, Pencil } from 'lucide';
  import { locale, t } from '../lib/i18n.svelte';
  import { course as app } from '../lib/course.svelte';
  import { reader, type Ref } from '../lib/reader.svelte';
  import { live } from '../lib/live.svelte';

  let { hidden = false }: { hidden?: boolean } = $props();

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
    reader.sources.map((source) => {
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

  let search = $state('');
  let order = $state('section');
  let results: HTMLDivElement;
  const words = $derived(search.toLowerCase().split(/\s+/).filter(Boolean));
  // Natural order keeps numbered assignments and YYYYMMDD lecture names together.
  const names = $derived(new Intl.Collator(locale.language, { numeric: true, sensitivity: 'base' }));
  const matches = $derived(
    entries
      .filter((entry) => {
        const name = [entry.name, entry.original, entry.kind].join(' ').toLowerCase();
        return words.every((word) => name.includes(word));
      })
      .sort((a, b) => names.compare(a.name, b.name) * (order === 'desc' ? -1 : 1)),
  );

  const groups = $derived.by(() => {
    if (order !== 'section') return [{ title: '', items: matches }];
    const chapter = app.chapterOf(app.viewingId);
    const here: Entry[] = [];
    const elsewhere: Entry[] = [];
    const others: Entry[] = [];
    for (const entry of matches) {
      if (entry.sections.includes(app.viewingId ?? '')) here.push(entry);
      else if (entry.sections.some((id) => chapter?.section_ids.includes(id))) elsewhere.push(entry);
      else others.push(entry);
    }
    return [
      { title: t("Used in this section"), items: here },
      { title: t("Used elsewhere in this chapter"), items: elsewhere },
      { title: here.length || elsewhere.length ? t("Other sources") : '', items: others },
    ].filter((group) => group.items.length);
  });
</script>

<section class="source-list" {hidden} aria-labelledby="sources-title">
  <header class="panel-head">
    <div class="panel-bar"><h2 id="sources-title">{t("Sources")}</h2></div>
    {#if reader.source}
      <button class="btn btn-quiet btn-small btn-flush back" onclick={() => (reader.sourceList = false)}>
        <Icon icon={ArrowLeft} size={16} /> {t("Back to {title}", { title: reader.source.title })}
      </button>
    {/if}
    {#if entries.length}
      <div class="panel-tools">
        <input type="search" bind:value={search} aria-label={t("Filter sources")} placeholder={t("Filter by file name…")} oninput={() => (results.scrollTop = 0)} />
        <select bind:value={order} aria-label={t("Sort sources")} onchange={() => (results.scrollTop = 0)}>
          <option value="section">{t("By section")}</option>
          <option value="asc">{t("Name A–Z")}</option>
          <option value="desc">{t("Name Z–A")}</option>
        </select>
      </div>
    {/if}
  </header>

  <div class="results" bind:this={results}>
    {#if !entries.length}
      <p class="panel-empty">{t("No documents are registered in this course yet. Add files in Studio.")}</p>
    {:else if !matches.length}
      <p class="panel-empty" role="status">{t("No sources match your search.")}</p>
    {:else}
      {#each groups as group (group.title)}
        {#if group.title}
          <!-- A filter must also reveal matches in groups the learner has folded. -->
          {#key search}
            <details open>
              <summary>{group.title} <span class="count">{group.items.length}</span></summary>
              {@render files(group.items)}
            </details>
          {/key}
        {:else}
          {@render files(group.items)}
        {/if}
      {/each}
    {/if}
  </div>
</section>

{#snippet files(items: Entry[])}
  <ul>
    {#each items as entry (entry.id)}
      <li>
        <button class="open" disabled={!entry.target} aria-current={reader.source?.source_id === entry.id ? 'true' : undefined} onclick={() => entry.target && reader.openSource(entry.target)}>
          <span class="kind" class:pdf={entry.kind === 'PDF'} aria-hidden="true">{entry.kind}</span>
          <span class="name">{entry.name}</span>
          {#if entry.sections.length > 1}
            <span class="usage">{t("{count} sections", { count: entry.sections.length })}</span>
          {/if}
          <span class="meta">
            {#if entry.original}<span>{t("From {name}", { name: entry.original })}</span>{/if}
            {#if entry.status === 'failed'}<span class="failed">{t("Could not be read")}</span>
            {:else if entry.unread}
              <span class="caution" title={t("Codex reads every page before teaching from it. Ask it in Studio to read the rest.")}>
                {entry.unread === 1 ? t("1 page not read yet") : t("{count} pages not read yet", { count: entry.unread })}
              </span>
            {:else if entry.unread === null && entry.status === 'needs_review'}<span class="caution">{t("Some pages not checked yet")}</span>{/if}
            {#if entry.problems}
              <span class="caution" title={t("Codex could not read part of these pages; the teacher checks them against the page.")}>
                {entry.problems === 1 ? t("1 page partly unreadable") : t("{count} pages partly unreadable", { count: entry.problems })}
              </span>
            {/if}
            {#if entry.sections.length === 1}
              <span>{app.section(entry.sections[0])?.title}</span>
            {:else if !entry.sections.length}
              <span>{t("Not used on the route")}</span>
            {/if}
            {#if entry.notes}<span class="mine"><Icon icon={Pencil} size={12} /> {entry.notes}</span>{/if}
          </span>
        </button>
      </li>
    {/each}
  </ul>
{/snippet}

<style>
  .source-list {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-height: 0;
  }

  .back {
    justify-self: start;
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: left;
  }

  .panel-tools {
    flex-wrap: nowrap;
  }

  .panel-tools input[type='search'] {
    min-width: 0;
  }

  select {
    width: auto;
    font-size: var(--step--1);
  }

  .results {
    container-type: inline-size;
    overflow: auto;
  }

  details + details {
    margin-top: 0.6rem;
  }

  summary {
    display: flex;
    align-items: center;
    padding: 0.35rem;
    color: var(--pencil);
    font-size: var(--step--1);
    font-weight: 600;
    border-radius: var(--radius);
  }

  .count {
    margin-left: auto;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .open {
    display: grid;
    grid-template-columns: 2.25rem minmax(0, 1fr) auto;
    column-gap: 0.65rem;
    row-gap: 0.1rem;
    align-items: center;
    width: 100%;
    padding: 0.5rem 0.35rem;
    border: none;
    border-radius: var(--radius);
    background: transparent;
    text-align: left;
    cursor: pointer;
  }

  summary:hover,
  .open:enabled:hover {
    background: var(--ground);
  }

  summary:focus-visible,
  .open:focus-visible {
    outline-offset: -2px;
  }

  .open[aria-current='true'] {
    background: var(--accent-wash);
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .open:disabled {
    cursor: not-allowed;
    opacity: 0.7;
  }

  .kind {
    grid-row: 1;
    padding-block: 0.2rem;
    text-align: center;
    font-size: var(--step--2);
    font-weight: 650;
    border-radius: var(--radius-s);
    overflow-wrap: anywhere;
    color: var(--good);
    background: var(--good-wash);
  }

  .kind.pdf {
    color: var(--accent);
    background: var(--accent-wash);
  }

  .name {
    font-size: var(--step-0);
    font-weight: 550;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  @container (max-width: 21rem) {
    .open {
      column-gap: 0.4rem;
      padding-inline: 0.2rem;
    }

    .name {
      font-size: var(--step--1);
    }
  }

  .usage {
    color: var(--pencil);
    font-size: var(--step--2);
    font-variant-numeric: tabular-nums;
  }

  .meta:empty {
    display: none;
  }

  .meta {
    grid-column: 2 / -1;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.15rem 0.6rem;
    font-size: var(--step--1);
    color: var(--pencil);
    overflow-wrap: anywhere;
  }

  .failed {
    color: var(--danger);
  }

  .caution {
    color: var(--caution);
  }

  .mine {
    color: var(--good);
    font-weight: 600;
  }
</style>
