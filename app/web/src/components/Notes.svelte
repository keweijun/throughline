<script lang="ts">
  import Icon from './Icon.svelte';
  import { BookmarkIcon, PageBookmarkIcon, DeleteIcon, GoIcon, NoteIcon } from '../lib/menu-icons';
  import { duration, scrollBehavior } from '../lib/motion';
  import InlineConfirm from './InlineConfirm.svelte';
  import Composer from './Composer.svelte';
  import AttachedImages from './AttachedImages.svelte';
  import PanelGroups from './PanelGroups.svelte';
  import PanelScope from './PanelScope.svelte';
  import { groupBySection, narrows, scopeCounts, type PanelScope as Scope } from '../lib/panel';
  import { markdown } from '../lib/markdown';
  import { locale, t } from '../lib/i18n.svelte';
  import { course } from '../lib/course.svelte';
  import { learning, type Annotation } from '../lib/learning.svelte';
  import { reader } from '../lib/reader.svelte';
  import { drafts } from '../lib/drafts.svelte';
  import { host } from '../lib/host.svelte';
  import { noteLabel as label } from '../lib/notes';
  import { contextMenu, type MenuSpec } from '../lib/menu.svelte';

  // Questions and Notes narrow and search their lists the same way.
  let scope = $state<Scope>('section');
  let scopeChosen = false;
  let search = $state('');
  let editing = $state<string | null>(null);
  // An edit is a draft like any other, so a look at another view does not lose it.
  const editKey = (id: string) => `note-edit:${id}`;
  let flash = $state<string | null>(null);

  const viewing = $derived(course.viewingId);
  // The note draft is kept per section, like the other writing boxes, so it survives a look elsewhere.
  const draftKey = $derived(`note:${viewing}`);
  const draft = $derived(drafts.get(draftKey));
  // A passage chosen with Note waits in the box above the text, as a passage chosen with Ask waits in Questions.
  const quote = $derived(learning.noteQuote);
  const words = $derived(search.toLowerCase().split(/\s+/).filter(Boolean));
  const matches = (a: Annotation) => words.every((w) => [a.passage, a.note, a.source?.label ?? ''].join(' ').toLowerCase().includes(w));
  // Notes on a chapter recap or quiz question belong to their chapter, not the section they were written from.
  const ownerOf = (a: Annotation) => learning.ownerChapter(a);
  const sectionOf = (a: Annotation) => a.section_id;
  const all = $derived(learning.annotations);
  const counts = $derived(scopeCounts(all, sectionOf, ownerOf));
  // Until the learner picks a scope, show the narrowest one that has something in it.
  $effect(() => {
    if (!scopeChosen) scope = counts.section ? 'section' : counts.chapter ? 'chapter' : 'all';
  });
  const groups = $derived(groupBySection(all.filter(matches), scope, sectionOf, ownerOf));

  const total = $derived(learning.annotations.length);

  async function add() {
    const passage = quote;
    const section = passage?.concept_id ?? viewing;
    const text = draft;
    const key = draftKey;
    const images = drafts.images(key);
    if (!section || (!text.trim() && !images.length)) return;
    const withImages = images.length ? { images } : {};
    // A quoted passage is saved as a highlight carrying the note, a note without one as the section's.
    const kind = passage ? 'highlight' : 'note';
    if (!(await learning.annotate(passage ? { kind, ...passage, note: text, ...withImages } : { kind, concept_id: section, note: text, ...withImages }))) return;
    if (learning.noteQuote === passage) learning.noteQuote = null;
    if (drafts.get(key) === text) drafts.set(key, '');
    if (JSON.stringify(drafts.images(key)) === JSON.stringify(images)) drafts.setImages(key, []);
    // The new note may land mid-list when several sections are shown; bring it into view.
    const added = [...learning.annotations].reverse().find((a) => a.kind === kind && a.section_id === section && a.note === text.trim());
    if (added) learning.focusAnnotation = added.id;
  }

  function start(item: Annotation) {
    drafts.set(editKey(item.id), item.note);
    drafts.setImages(editKey(item.id), item.images ?? []);
    editing = item.id;
    requestAnimationFrame(() => document.getElementById(`note-edit-${item.id}`)?.focus());
  }

  function stopEditing(item: Annotation) {
    drafts.set(editKey(item.id), '');
    drafts.setImages(editKey(item.id), []);
    if (editing === item.id) editing = null;
  }

  async function saveEdit(item: Annotation) {
    const key = editKey(item.id);
    const text = drafts.get(key);
    // A bookmark's note has no images, so its edit leaves them out.
    const images = item.kind === 'bookmark' ? undefined : drafts.images(key);
    if (item.kind === 'note' && !text.trim() && !images?.length) return;
    if (await learning.editNote(item.id, text, images)) stopEditing(item);
  }

  // Deleting a note, which the learner wrote, is confirmed beside it; a bare highlight or bookmark goes at once.
  let confirming = $state<string | null>(null);

  function remove(item: Annotation) {
    if (item.note && confirming !== item.id) {
      confirming = item.id;
      return;
    }
    confirming = null;
    void learning.removeAnnotation(item.id);
  }

  function locationLabel(item: Annotation) {
    if (item.source?.label) return item.source.label;
    if (item.task_id) return t("Exercise");
    if (item.key_points) return t("Key points");
    if (item.sheet_id) return learning.sheets.find((s) => s.id === item.sheet_id)?.title ?? t("Sheets");
    const channel = course.turn(item.turn_id)?.channel;
    if (channel === 'drill') return t("Drill session");
    if (channel === 'sidequestion') return t("Answer to a side question");
    return '';
  }

  // A note's menu (ADR 0031) offers what its buttons do.
  const noteMenu = (item: Annotation): MenuSpec | null =>
    editing === item.id
      ? null
      : {
          label: label(item),
          items: [
            item.kind !== 'note' && { label: t("Go to"), icon: GoIcon, run: () => learning.goTo(item) },
            host.offer.learn && !item.from_sender && { label: item.note ? t("Edit") : t("Add note"), icon: NoteIcon, run: () => start(item) },
            host.offer.learn && { label: t("Delete"), icon: DeleteIcon, run: () => remove(item), danger: true },
          ],
        };

  $effect(() => {
    const id = learning.focusAnnotation;
    if (!id || !reader.panelShown || reader.panelTab !== 'notes') return;
    const item = learning.annotations.find((a) => a.id === id);
    if (item && !matches(item)) search = '';
    if (item && (item.section_id !== viewing || learning.ownerChapter(item))) {
      scope = 'all';
      scopeChosen = true;
    }
    learning.focusAnnotation = null;
    // A clicked highlight's Add note or Edit note opens its note here for editing.
    if (learning.editAnnotation) {
      learning.editAnnotation = false;
      if (host.offer.learn && item && !item.from_sender) start(item);
    }
    flash = id;
    requestAnimationFrame(() => document.getElementById(`annotation-${id}`)?.scrollIntoView({ block: 'center', behavior: scrollBehavior() }));
    const timer = setTimeout(() => (flash = null), duration('highlight'));
    return () => clearTimeout(timer);
  });
</script>

{#snippet editingNote()}{t("Editing note")}{/snippet}

<section class="notes-panel panel-view" aria-labelledby="notes-title">
  <header class="panel-head">
    <div class="panel-bar"><h2 id="notes-title">{t("Notes")}</h2></div>
    <!-- How to make notes is said until there is one; the filter shows once it would change the list. -->
    {#if !total}
      <p class="panel-intro">{t("Select text in a lesson or source to highlight it or add a note.")}</p>
    {/if}
    {#if narrows(counts)}
      <PanelScope bind:scope {counts} label={t("Show notes from")} onchoose={() => (scopeChosen = true)} />
    {/if}
    {#if total > 4}
      <div class="panel-tools">
        <input type="search" bind:value={search} aria-label={t("Search notes")} placeholder={t("Search your notes…")} />
      </div>
    {/if}
  </header>

  <div class="panel-list">
    {#snippet noteText(item: Annotation)}
      <div class="text prose" use:markdown={{ passage: false, language: locale.language, text: item.note, breaks: true }}></div>
    {/snippet}
    {#snippet note(item: Annotation)}
      {@const where = locationLabel(item)}
      <!-- A section's note is its words alone, as a highlight is its passage; the kind stays for screen readers. -->
      {@const bare = item.kind === 'note' && !!item.note && editing !== item.id}
      {@const jump = item.kind !== 'note' && editing !== item.id && confirming !== item.id}
      <article id="annotation-{item.id}" class="item {item.kind}" class:flash={flash === item.id} use:contextMenu={() => noteMenu(item)}>
        <div class="entry">
          {#snippet caption()}
            <span class="kind" class:visually-hidden={bare || (item.kind === 'highlight' && !!item.passage)}>{label(item)}</span>
            {#if where}<span>{where}</span>{/if}
            {#if item.from_sender}<span>{t("From the shared course")}</span>{/if}
          {/snippet}
          {#if jump && !item.passage}
            <button class="caption jump" title={t("Go to")} onclick={() => learning.goTo(item)}>
              <span class="visually-hidden">{t("Go to")}</span>
              <Icon icon={item.source ? PageBookmarkIcon : BookmarkIcon} size={16} />
              {@render caption()}
            </button>
          {:else}
            <div class="caption">{@render caption()}</div>
          {/if}
          {#if item.passage}
            {#if jump}
              <button
                class="passage jump prose"
                aria-label={t("Go to")}
                aria-describedby="passage-{item.id}"
                title={t("Go to")}
                onclick={(event) => {
                  if (event.target instanceof Element && event.target.closest('a')) return;
                  if (event.detail && !window.getSelection()?.isCollapsed) return;
                  void learning.goTo(item);
                }}
              >
                <span id="passage-{item.id}" use:markdown={{ passage: false, language: locale.language, text: item.passage }}></span>
              </button>
            {:else}
              <blockquote class="passage prose" use:markdown={{ passage: false, language: locale.language, text: item.passage }}></blockquote>
            {/if}
          {/if}
          {#if bare}{@render noteText(item)}{/if}
        </div>
        {#if editing === item.id}
          <Composer
            id="note-edit-{item.id}"
            value={drafts.get(editKey(item.id))}
            onvalue={(value) => drafts.set(editKey(item.id), value)}
            label={t("Note")}
            placeholder={t("Write your note…")}
            submitLabel={t("Save")}
            mark="save"
            onsubmit={() => void saveEdit(item)}
            header={editingNote}
            onclose={() => stopEditing(item)}
            oncancel={() => stopEditing(item)}
            closeLabel={t("Cancel")}
            imagesKey={item.kind === 'bookmark' ? undefined : editKey(item.id)}
            imagesAlone={item.kind === 'note'}
            allowEmpty={item.kind !== 'note'}
          />
        {:else}
          {#if item.note && !bare}{@render noteText(item)}{/if}
          <AttachedImages images={item.images ?? []} small />
          {#if confirming === item.id}
            <InlineConfirm compact danger message={t("Delete this note?")} confirmLabel={t("Delete")} onconfirm={() => remove(item)} oncancel={() => (confirming = null)} />
          {:else if host.offer.learn}
            <div class="actions">
              {#if !item.from_sender}
                {@const editLabel = item.note ? t("Edit") : t("Add note")}
                <button class="btn btn-quiet btn-small btn-round" aria-label={editLabel} title={editLabel} onclick={() => start(item)}>
                  <Icon icon={NoteIcon} size={16} />
                </button>
              {/if}
              <button class="btn btn-quiet btn-small btn-round delete" aria-label={t("Delete")} title={t("Delete")} onclick={() => remove(item)}>
                <Icon icon={DeleteIcon} size={16} />
              </button>
            </div>
          {/if}
        {/if}
      </article>
    {/snippet}
    <PanelGroups
      {groups}
      {scope}
      key={(a) => a.id}
      item={note}
      empty={words.length ? t("No notes match your search.") : !total ? t("No highlights, notes or bookmarks yet.") : scope === 'chapter' ? t("No notes in this chapter yet.") : t("No notes in this section yet.")}
    />
  </div>

  {#if host.offer.learn && (viewing || quote)}
    {#snippet target()}
      {quote ? t("Note on this passage") : t("Note on {section}", { section: course.section(viewing)?.title ?? '' })}
    {/snippet}
    <div class="panel-foot">
      <Composer
        id="section-note"
        value={draft}
        onvalue={(value) => drafts.set(draftKey, value)}
        label={quote ? t("Note on this passage") : t("Add a note to this section")}
        placeholder={quote ? t("Write your note on this passage…") : t("Add a note to this section…")}
        submitLabel={t("Add note")}
        mark="save"
        onsubmit={add}
        header={target}
        quote={quote ? { text: quote.passage, source: quote.source?.label, id: 'note-selection', mine: true } : null}
        onremovequote={() => (learning.noteQuote = null)}
        compact
        imagesKey={draftKey}
        imagesAlone
      />
    </div>
  {/if}
</section>

<style>
  .panel-view > .panel-head {
    margin-bottom: 0.5rem;
  }

  .panel-list {
    container-type: inline-size;
    --panel-item-gap: 0;
  }

  .item {
    --flash: var(--mine-wash);
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: start;
    row-gap: 0.35rem;
    padding-block: 0.7rem;
    border-bottom: var(--frame-border);
  }

  .entry {
    display: grid;
    align-content: center;
    min-height: var(--control-small);
    grid-template-columns: minmax(0, 1fr);
    padding-right: 0.4rem;
  }

  .caption {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.1rem 0.45rem;
    font-size: var(--step--1);
    color: var(--pencil);
    overflow-wrap: anywhere;
  }

  .caption:has(> :not(.visually-hidden)) + .passage {
    margin-top: 0.35rem;
  }

  .kind {
    font-weight: 600;
    color: var(--ink-soft);
  }

  .jump {
    background: transparent;
    text-align: left;
    cursor: pointer;
    user-select: text;
  }

  /* Hovered, a passage takes a faint tint of its green: enough to say it can be clicked. */
  .passage.jump:hover,
  .passage.jump:focus-visible {
    background: color-mix(in srgb, var(--mine) 7%, transparent);
  }

  .passage {
    margin: 0;
    padding: 0.2rem 0.65rem;
    border: 0;
    border-left: 3px solid var(--mine);
    border-radius: 0 var(--radius) var(--radius) 0;
    transition: background-color var(--quick) var(--ease-out);
    font-size: var(--step-0);
    max-height: 7rem;
    overflow: auto;
  }

  .passage :global(.katex-display) {
    margin: 0;
  }

  .passage :global(.katex-display > .katex) {
    text-align: left;
  }

  .text {
    font-family: var(--sans);
    font-size: var(--step-0);
    overflow-wrap: anywhere;
  }

  .item > :global(:not(.entry, .actions)) {
    grid-column: 1 / -1;
  }

  .actions {
    grid-area: 1 / 2;
    display: flex;
    opacity: 0;
  }

  .item:hover .actions,
  .item:focus-within .actions {
    opacity: 1;
  }

  /* Keep the reading width for display math when the splitter is near its minimum. */
  @container (max-width: 21rem) {
    .actions {
      flex-direction: column;
    }

    .actions .btn {
      width: var(--control-mini);
      min-height: var(--control-mini);
      height: var(--control-mini);
    }

    .passage :global(.katex-display) {
      font-size: var(--step--1);
    }
  }

  .delete:hover,
  .delete:focus-visible {
    color: var(--danger);
    background: var(--danger-wash);
  }
</style>
