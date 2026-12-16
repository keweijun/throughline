<script lang="ts">
  import type { Snippet } from 'svelte';
  import { editor, type ChipRange } from '../lib/editor';
  import type { CompletionSource } from '@codemirror/autocomplete';
  import type { EditorView } from '@codemirror/view';
  import { markdown, hasMath } from '../lib/markdown';
  import { api, courseUrl } from '../lib/api';
  import { app } from '../lib/store.svelte';
  import { locale, t } from '../lib/i18n.svelte';

  /**
   * The one writing box. Everything that becomes part of what is sent sits inside its frame: where it goes (`header`),
   * a quoted passage, the text, a preview of its math, attached images, and the tools and send button along the bottom.
   * Actions on what the box belongs to (hints, going back to a passage) stay outside it.
   */
  let {
    id,
    value,
    onvalue,
    label,
    placeholder,
    submitLabel,
    onsubmit,
    disabled = false,
    allowEmpty = false,
    header,
    onclose,
    closeLabel,
    oncancel,
    quote,
    onremovequote,
    imagesKey,
    imagesAlone = false,
    preview = true,
    tools,
    actions,
    submit = true,
    mark = 'send',
    rows = 2,
    compact = false,
    completions,
    onchips,
    onrecall,
    onview,
    onfiles,
    imageScope = '',
  }: {
    id?: string;
    value: string;
    onvalue: (value: string) => void;
    label: string;
    placeholder: string;
    /** A verb saying what sending does: Ask, Check answer, Add note. */
    submitLabel: string;
    onsubmit: () => void;
    disabled?: boolean;
    /** Sending with nothing written is a choice too, such as starting a lesson with no special request. */
    allowEmpty?: boolean;
    /** Where the text goes and what happens to it. */
    header?: Snippet;
    /** Shows a close button in the header: leave a follow-up, stop asking, stop editing. */
    onclose?: () => void;
    closeLabel?: string;
    /** Escape in the text calls this, as when editing something already saved. */
    oncancel?: () => void;
    quote?: { text: string; source?: string; id?: string } | null;
    onremovequote?: () => void;
    /** The draft key the attached images are kept under (app.drafts.images); without one the box takes no images. */
    imagesKey?: string;
    /** Images alone are enough to send, as for an answer worked on paper. */
    imagesAlone?: boolean;
    /** Show the rendered math under the text while it has any. */
    preview?: boolean;
    /** Switches for how the text is sent, such as pausing the lesson, at the start of the bottom row. */
    tools?: Snippet;
    /** Buttons beside the send button at the end of the bottom row, such as Stop. */
    actions?: Snippet;
    /** False when `actions` holds the one button that stands where Send does, as Stop does while Codex works. */
    submit?: boolean;
    /** The round button's sign: an arrow where the text goes to the teacher or Codex, a check where it stays with the learner (notes). Its name is submitLabel. */
    mark?: 'send' | 'save';
    rows?: number;
    /** Empty and unfocused, the box rests as one line, its header and tools out of the way of what is listed above it. */
    compact?: boolean;
    /** Suggestions beside LaTeX, and the chips they leave in the text (see lib/editor). */
    completions?: CompletionSource[];
    onchips?: (chips: ChipRange[]) => void;
    onrecall?: () => string | null;
    onview?: (view: EditorView) => void;
    /** `library` while Studio works on the library page, where images wait in the library's intake. */
    imageScope?: string;
    /** Takes files that are not images, dropped, pasted or chosen; without it the box takes images only. */
    onfiles?: (files: File[]) => void;
  } = $props();

  const IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp';
  const images = $derived(imagesKey ? app.drafts.images(imagesKey) : []);
  let uploading = $state(0);
  let dragging = $state(false);
  let picker = $state<HTMLInputElement>();
  const hintId = $derived(`${id ?? 'composer'}-keys`);

  let focused = $state(false);
  const resting = $derived(compact && !focused && !dragging && !uploading && !value.trim() && !images.length && !quote);

  const ready = $derived(!disabled && !uploading && (allowEmpty || value.trim() !== '' || (imagesAlone && images.length > 0)));

  // The preview follows the text after a pause, so typing stays smooth; the learner can hide it.
  let rendered = $state('');
  let showPreview = $state(true);
  const math = $derived(preview && hasMath(value));
  $effect(() => {
    const text = value;
    const timer = setTimeout(() => (rendered = preview && hasMath(text) ? text : ''), 150);
    return () => clearTimeout(timer);
  });

  function send() {
    if (ready) onsubmit();
  }

  async function attach(files: File[]) {
    // The key is fixed when the upload starts, so an image never lands in a box the learner has since switched to.
    const key = imagesKey;
    if (!key) return;
    for (const file of files.filter((f) => f.type.startsWith('image/'))) {
      uploading += 1;
      const result = await app.act(() => api.upload<{ image: string }>(`/api/images${imageScope ? `?scope=${imageScope}` : ''}`, file));
      uploading -= 1;
      const current = app.drafts.images(key);
      if (result && !current.includes(result.image)) app.drafts.setImages(key, [...current, result.image]);
    }
  }

  function remove(name: string) {
    if (imagesKey) app.drafts.setImages(imagesKey, images.filter((n) => n !== name));
  }

  const imageFiles = (data: DataTransfer | null) => [...(data?.files ?? [])].filter((f) => f.type.startsWith('image/'));
  const otherFiles = (data: DataTransfer | null) => (onfiles ? [...(data?.files ?? [])].filter((f) => !f.type.startsWith('image/')) : []);

  /** Images go to the box's images, other files to `onfiles`; true when anything was taken. */
  function take(data: DataTransfer | null) {
    const images = imagesKey ? imageFiles(data) : [];
    const others = otherFiles(data);
    if (images.length) void attach(images);
    if (others.length) onfiles?.(others);
    return images.length + others.length > 0;
  }

  function paste(event: ClipboardEvent) {
    if (!take(event.clipboardData)) return false;
    event.preventDefault();
    return true;
  }

  function dragover(event: DragEvent) {
    if (!(imagesKey || onfiles) || !event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    dragging = true;
  }

  function drop(event: DragEvent) {
    dragging = false;
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    take(event.dataTransfer);
  }

  let filePicker = $state<HTMLInputElement>();

  const url = (name: string) => (imageScope ? `/api/images/${encodeURIComponent(name)}?scope=${imageScope}` : courseUrl(`/api/images/${encodeURIComponent(name)}`));
</script>

<form
  class="composer"
  class:dragging
  class:resting
  onfocusin={() => (focused = true)}
  onfocusout={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) focused = false;
  }}
  aria-label={label}
  onsubmit={(event) => {
    event.preventDefault();
    send();
  }}
  ondragover={dragover}
  ondragleave={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) dragging = false;
  }}
  ondrop={drop}
>
  {#if header || onclose}
    <div class="head">
      <div class="target">{@render header?.()}</div>
      {#if onclose}
        <button type="button" class="icon" onclick={onclose} aria-label={closeLabel} title={closeLabel}>
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg>
        </button>
      {/if}
    </div>
  {/if}
  {#if quote}
    <div class="quote">
      <blockquote id={quote.id} class="prose asked-passage" use:markdown={{ passage: false, language: locale.language, text: quote.text }}></blockquote>
      <p class="from">
        {#if quote.source}<span>{t("From {source}", { source: quote.source })}</span>{/if}
        <button type="button" class="link" onclick={onremovequote}>{t("Remove quote")}</button>
      </p>
    </div>
  {/if}
  <div
    class="field"
    use:editor={{ value, id, label, placeholder, rows, describedBy: hintId, onchange: onvalue, onsend: send, oncancel, onpaste: paste, completions, onchips, onrecall, onview }}
  ></div>
  {#if math && showPreview && rendered}
    <section class="preview" aria-label={t("Preview")}>
      <div class="prose" use:markdown={{ passage: false, language: locale.language, text: rendered, breaks: true }}></div>
    </section>
  {/if}
  {#if images.length || uploading}
    <ul class="images" aria-label={t("Attached images")}>
      {#each images as name, i (name)}
        <li>
          <a href={url(name)} target="_blank" rel="noopener"><img src={url(name)} alt={t('Attached image {number}', { number: i + 1 })} /></a>
          <button type="button" class="drop" onclick={() => remove(name)} aria-label={t('Remove image {number}', { number: i + 1 })} title={t('Remove image {number}', { number: i + 1 })}>
            <svg viewBox="0 0 20 20" width="10" height="10" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
          </button>
        </li>
      {/each}
      {#if uploading}<li class="pending" aria-live="polite">{t("Attaching…")}</li>{/if}
    </ul>
  {/if}
  <div class="bar">
    {#if imagesKey}
      <input
        bind:this={picker}
        hidden
        type="file"
        accept={IMAGE_TYPES}
        multiple
        tabindex="-1"
        aria-hidden="true"
        onchange={(e) => {
          const input = e.currentTarget;
          void attach([...(input.files ?? [])]);
          input.value = '';
        }}
      />
      <button type="button" class="icon" onclick={() => picker?.click()} aria-label={t("Attach images")} title={t("Attach images · or paste or drop them here")}>
        <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">
          <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2" />
          <circle cx="7.25" cy="8" r="1.5" />
          <path d="M3 14.5l4.25-4 3.25 3 2.5-2.25 4.25 3.75" />
        </svg>
      </button>
    {/if}
    {#if onfiles}
      <input
        bind:this={filePicker}
        hidden
        type="file"
        multiple
        tabindex="-1"
        aria-hidden="true"
        onchange={(e) => {
          const input = e.currentTarget;
          const files = [...(input.files ?? [])];
          const images = files.filter((f) => f.type.startsWith('image/'));
          if (images.length && imagesKey) void attach(images);
          const others = files.filter((f) => !f.type.startsWith('image/'));
          if (others.length) onfiles(others);
          input.value = '';
        }}
      />
      <button type="button" class="icon" onclick={() => filePicker?.click()} aria-label={t("Attach files")} title={t("Attach files · or drop them here")}>
        <svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round">
          <path d="M14.5 9.5l-5.3 5.3a3.2 3.2 0 0 1-4.5-4.5l6-6a2.1 2.1 0 0 1 3 3l-6 6a1 1 0 0 1-1.5-1.5l5.3-5.3" />
        </svg>
      </button>
    {/if}
    {#if math}
      <button
        type="button"
        class="icon math"
        aria-pressed={showPreview}
        onclick={() => (showPreview = !showPreview)}
        aria-label={showPreview ? t("Hide math preview") : t("Show math preview")}
        title={showPreview ? t("Hide math preview") : t("Show math preview")}
      >∑</button>
    {/if}
    {@render tools?.()}
    <span class="keys" id={hintId}>{t("Enter to send, Shift+Enter for a new line")}</span>
    {@render actions?.()}
    {#if submit}
      <button class="btn btn-small btn-primary btn-round send" type="submit" disabled={!ready} aria-label={submitLabel} title={submitLabel}>
        <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          {#if mark === 'save'}<path d="M4.5 10.5l3.5 3.5 7.5-8" />{:else}<path d="M10 15.5v-11M5.5 9 10 4.5 14.5 9" />{/if}
        </svg>
      </button>
    {/if}
  </div>
</form>

<style>
  .composer {
    animation: enter-fade var(--settle) ease;
    display: grid;
    min-width: 0;
    border: 1px solid var(--rule-strong);
    border-radius: var(--radius-l);
    background: var(--raised);
    box-shadow: 0 1px 3px var(--shadow-near), 0 6px 18px -7px var(--shadow-far);
    transition: border-color var(--quick) ease, box-shadow var(--quick) ease;
  }

  .composer:hover {
    border-color: var(--pencil);
  }

  .composer.dragging,
  .composer:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-wash), 0 8px 22px -5px var(--shadow-far);
  }

  .composer.dragging {
    border-style: dashed;
    background: var(--accent-wash);
  }

  /* The frame's own labels are interface, not text to quote: a selection dragged past a short exercise stays in it. */
  .head,
  .bar {
    user-select: none;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
    padding: 0.45rem 0.45rem 0 0.8rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .target {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }

  .quote {
    animation: enter-fade var(--quick) ease;
    display: grid;
    gap: 0.15rem;
    margin: 0.5rem 0.75rem 0;
  }

  .from {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .link {
    padding: 0;
    border: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
  }

  .preview {
    animation: enter-fade var(--quick) ease;
    margin: 0 0.8rem;
    padding: 0.45rem 0 0.2rem;
    border-top: 1px dashed var(--rule);
    font-size: var(--step-0);
    color: var(--ink-soft);
    max-height: 14rem;
    overflow: auto;
  }

  /* The preview checks the math, so it keeps the size of the text it renders. */
  .preview .prose {
    font-size: inherit;
  }

  .images {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin: 0;
    padding: 0.4rem 0.8rem 0.1rem;
    list-style: none;
  }

  .images li {
    animation: enter-pop var(--quick) var(--ease-out);
    position: relative;
  }

  .images img {
    display: block;
    width: 4.5rem;
    height: 4.5rem;
    object-fit: cover;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    background: var(--sheet);
  }

  .images .drop {
    position: absolute;
    top: -0.4rem;
    right: -0.4rem;
    display: grid;
    place-items: center;
    width: 1.25rem;
    height: 1.25rem;
    padding: 0;
    border: 1px solid var(--rule-strong);
    border-radius: 50%;
    background: var(--raised);
    color: var(--ink-soft);
    cursor: pointer;
  }

  .images .drop:hover {
    color: var(--danger);
    border-color: var(--danger);
  }

  .images .pending {
    display: grid;
    place-items: center;
    width: 4.5rem;
    height: 4.5rem;
    border: 1px dashed var(--rule-strong);
    border-radius: var(--radius);
    font-size: var(--step--1);
    color: var(--pencil);
  }

  .bar {
    container: composer-bar / inline-size;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.35rem;
    padding: 0.5rem 0.65rem 0.6rem;
    background: var(--sheet);
    border-top: 1px solid var(--rule);
    border-radius: 0 0 var(--radius-l) var(--radius-l);
  }

  .icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 1.9rem;
    height: 1.9rem;
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: var(--pencil);
    font-size: 1rem;
    cursor: pointer;
  }

  .icon:hover {
    background: var(--accent-wash);
    color: var(--accent);
  }

  .math {
    font-family: var(--serif);
  }

  .math[aria-pressed='true'] {
    color: var(--accent);
  }

  .keys {
    margin-left: auto;
    padding-inline: 0.25rem;
    font-size: var(--step--1);
    color: var(--pencil);
    opacity: 0;
    transition: opacity var(--quick) ease;
  }

  /* A narrow box (Studio with a document beside it) needs its room for the chips and Send, so the hint goes first. */
  @container composer-bar (max-width: 40rem) {
    .keys {
      display: none;
    }

    /* What stood after the hint keeps to the right, as it did. */
    .keys + :global(*) {
      margin-left: auto;
    }
  }

  /* The keys matter while writing; at rest the bar shows only what can be done. */
  .composer:focus-within .keys {
    opacity: 1;
  }

  .send {
    flex: none;
  }

  /* At rest only the text line shows; writing in it brings back where it goes and the tools. */
  .resting .head,
  .resting .bar {
    display: none;
  }

  .resting .field :global(.cm-content) {
    min-height: 1.5em;
  }
</style>
