<script lang="ts">
  import { DeleteIcon, GoIcon, NoteIcon } from '../lib/menu-icons';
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
  const shown = $derived(groups.reduce((n, g) => n + g.items.length, 0));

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

{#snippet editingNote()}{t("Editing note · only you see this")}{/snippet}

<section class="notes-panel panel-view" aria-labelledby="notes-title">
  <header class="panel-head">
    <div class="panel-bar"><h2 id="notes-title">{t("Notes")}</h2></div>
    <!-- How to make notes is said until there is one; the filter shows once it would change the list. -->
    {#if !total}
      <p class="panel-intro">{t("Select text in a lesson or source to highlight it or add a note. Only you see these; the teacher does not.")}</p>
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
    {#snippet note(item: Annotation)}
      <article id="annotation-{item.id}" class="item card {item.kind}" class:flash={flash === item.id} use:contextMenu={() => noteMenu(item)}>
        <p class="kind">
          {label(item)}{#if item.source?.label}<span class="where"> · {item.source.label}</span>{:else if item.task_id}<span class="where"> · {t("Exercise")}</span>{:else if item.key_points}<span class="where"> · {t("Key points")}</span>{:else if item.sheet_id}<span class="where"> · {learning.sheets.find((s) => s.id === item.sheet_id)?.title ?? t("Sheets")}</span>{:else if course.turn(item.turn_id)?.channel === 'drill'}<span class="where"> · {t("Drill session")}</span>{:else if course.turn(item.turn_id)?.channel === 'sidequestion'}<span class="where"> · {t("Answer to a side question")}</span>{/if}{#if item.from_sender}<span class="where"> · {t("From the shared course")}</span>{/if}
        </p>
        {#if item.passage}
          <blockquote class="prose" use:markdown={{ passage: false, language: locale.language, text: item.passage }}></blockquote>
        {/if}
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
          {#if item.note}<div class="text prose" use:markdown={{ passage: false, language: locale.language, text: item.note, breaks: true }}></div>{/if}
          <AttachedImages images={item.images ?? []} small />
          {#if confirming === item.id}
            <InlineConfirm compact danger message={t("Delete this note?")} confirmLabel={t("Delete")} onconfirm={() => remove(item)} oncancel={() => (confirming = null)} />
          {:else}
          <div class="actions">
            {#if item.kind !== 'note'}
              <button class="btn btn-quiet btn-small" onclick={() => learning.goTo(item)}>{t("Go to")}</button>
            {/if}
            <!-- A note that came with a shared course is the sender's (ADR 0020): it can be deleted, not changed. -->
            {#if host.offer.learn && !item.from_sender}
              <button class="btn btn-quiet btn-small" onclick={() => start(item)}>{item.note ? t("Edit") : t("Add note")}</button>
            {/if}
            {#if host.offer.learn}
              <button class="btn btn-quiet btn-small" onclick={() => remove(item)}>{t("Delete")}</button>
            {/if}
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
      {quote ? t("Note on this passage · only you see this") : t("Note on {section} · only you see this", { section: course.section(viewing)?.title ?? '' })}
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
        quote={quote ? { text: quote.passage, source: quote.source?.label, id: 'note-selection' } : null}
        onremovequote={() => (learning.noteQuote = null)}
        compact
        imagesKey={draftKey}
        imagesAlone
      />
    </div>
  {/if}
</section>

<style>
  .item {
    --flash: var(--mine-wash);
    display: grid;
    gap: 0.35rem;
    padding: 0.6rem 0.7rem;
    border-left: 3px solid var(--mine);
  }

  .kind {
    font-size: var(--step--1);
    font-weight: 600;
    color: var(--ink-soft);
  }

  .where {
    font-weight: 400;
    color: var(--pencil);
  }

  blockquote {
    margin: 0;
    padding: 0.35rem 0.6rem;
    background: var(--mine-wash);
    font-family: var(--serif);
    font-size: var(--step-0);
    max-height: 7rem;
    overflow: auto;
  }

  .text {
    font-size: var(--step-0);
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.2rem;
  }
</style>
