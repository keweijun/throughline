<script lang="ts">
  import { centreInWindow } from '../lib/floating';
  import { AskIcon, CopyIcon, EraseIcon, HighlightIcon, NoteIcon } from '../lib/menu-icons';
  import Icon from './Icon.svelte';
  import { Pencil, QuestionMark, X } from 'lucide';
  import { selectionMarkdown } from '../lib/selection';
  import { t } from '../lib/i18n.svelte';
  import { course } from '../lib/course.svelte';
  import { learning, type Annotation, type AnnotationSource, type NoteQuote } from '../lib/learning.svelte';
  import { reader } from '../lib/reader.svelte';
  import { seen } from '../lib/seen.svelte';
  import { host } from '../lib/host.svelte';
  import { stageScroll } from '../lib/stage';
  import { highlightAt, occurrenceOf, passagesAt } from '../lib/highlight';
  import { PASSAGE_AREAS, areaOf, canHighlight, type PassageAnchor } from '../lib/passage.svelte';
  import { fromKeyboard, menu } from '../lib/menu.svelte';

  type Pending = {
    text: string;
    occurrence: number;
    turnId: string | null;
    source?: string;
    questionId?: string;
    unit?: string;
    taskId?: string;
    /** The section the passage belongs to when it is not the page's, such as an exercise's on a chapter or review page. */
    conceptId?: string;
    /** Where a highlight of it is kept; none for text that can only be asked about. */
    anchor: PassageAnchor | null;
  };

  let visible = $state(false);
  let left = $state(0);
  let top = $state(0);
  /** The passage the toolbar points at, and which side of it the toolbar sits on. */
  let anchor = $state<DOMRect | null>(null);
  let side = $state<'above' | 'below'>('above');
  let caret = $state(0);
  let pop: HTMLElement | undefined = $state();
  let pending = $state<Pending | null>(null);
  /** A highlight the learner clicked: the toolbar then edits or removes it instead of offering new ones. */
  let target = $state<Annotation | null>(null);

  // Text that has a place to keep a highlight can be highlighted and noted; anything in a passage area can be asked about (ADR 0029).
  const annotatable = $derived(!!pending && (!!pending.anchor || !!pending.unit));

  const scope = (node: Node | null | undefined) => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(PASSAGE_AREAS) ?? null;

  function place(rect: DOMRect) {
    anchor = rect;
  }

  // Once shown, centre on the passage at its real size, above it so the next lines stay readable, or below it when the
  // window edge is too close.
  $effect(() => {
    if (!pop || !anchor) return;
    const { width, height } = pop.getBoundingClientRect();
    const gap = 10;
    // Keep the toolbar inside the stage, below the course bar and clear of the scroll padding.
    const stage = document.getElementById('stage');
    const clear = stage ? parseFloat(getComputedStyle(stage).scrollPaddingTop) || 0 : 0;
    const edge = (stage?.getBoundingClientRect().top ?? 0) + clear + 8;
    const fitsAbove = anchor.top - gap - height >= edge;
    const fitsBelow = anchor.bottom + gap + height <= window.innerHeight - 8;
    side = fitsAbove || !fitsBelow ? 'above' : 'below';
    top = side === 'above' ? Math.max(edge, anchor.top - gap - height) : Math.min(anchor.bottom + gap, window.innerHeight - height - 8);
    const centre = anchor.left + anchor.width / 2;
    left = centreInWindow(centre, width);
    caret = Math.max(12, Math.min(centre - left, width - 12));
  });

  /** The learner's highlight under a click. */
  function clickedHighlight(x: number, y: number): { annotation: Annotation; rect: DOMRect } | null {
    const hit = highlightAt(x, y);
    const annotation = hit && learning.annotations.find((a) => a.id === hit.id);
    return annotation ? { annotation, rect: hit.rect } : null;
  }

  function capture(point?: { x: number; y: number; on: EventTarget | null }) {
    visible = false;
    target = null;
    if (!host.offer.learn) return;
    const selection = window.getSelection();
    if (!selection?.rangeCount || !selection.toString().trim()) {
      // A plain click on a highlight offers to note or remove it; links and controls inside keep their own clicks.
      const on = point?.on instanceof Element ? point.on : null;
      const plain = point && !on?.closest('a, button, input, textarea, select, .citation');
      const hit = plain ? clickedHighlight(point.x, point.y) : null;
      // A passage the learner asked about opens its question beside the lesson, as its margin marker does.
      const asked = plain && !hit ? passagesAt('asked', point.x, point.y) : null;
      if (asked) {
        learning.focusThread = asked.ids[0];
        reader.openPanel('questions');
        return;
      }
      if (!hit) return;
      target = hit.annotation;
      pending = null;
      place(hit.rect);
      visible = true;
      return;
    }
    const area = scope(selection.anchorNode);
    if (!area || area !== scope(selection.focusNode)) return;
    const text = selectionMarkdown(selection, area);
    if (!text) return;
    const anchor = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement;
    const range = selection.getRangeAt(0);
    // Which repeat of the passage was selected, counted in the element its highlight is painted in (a PDF page's text).
    const occurrence = (passage: string) =>
      area.dataset.sourceLabel
        ? occurrenceOf(anchor?.closest<HTMLElement>('.textLayer') ?? area, passage, range, { loose: true, skip: '.number, .katex, .citation, .widget' })
        : occurrenceOf(area, passage, range);
    const declared = areaOf(area);
    if (area.dataset.sourceLabel) {
      const passage = text.replace(/\s+/g, ' ').trim();
      const source = anchor?.closest<HTMLElement>('[data-source-label]')?.dataset.sourceLabel ?? area.dataset.sourceLabel;
      pending = { text: passage, occurrence: occurrence(passage), turnId: null, source, unit: anchor?.closest<HTMLElement>('[data-unit]')?.dataset.unit, anchor: null };
    } else if (declared) {
      const kept = canHighlight(declared) ? declared.anchor : null;
      const on = declared.anchor;
      // A question about it carries its exercise, or the lesson it is in (a check question's); a side-question answer's
      // stays in its thread.
      const taskId = on && 'task_id' in on ? on.task_id : undefined;
      const lesson = area.closest<HTMLElement>('[data-turn-id]')?.dataset.turnId;
      const turnId = taskId ? null : on && 'turn_id' in on ? (course.turn(on.turn_id)?.channel === 'mainline' ? on.turn_id : null) : (lesson && course.turn(lesson)?.channel === 'mainline' ? lesson : null);
      pending = { text: text.trim(), occurrence: kept ? occurrence(text) : 0, turnId, taskId, conceptId: declared.section, anchor: kept,
                  questionId: area.closest<HTMLElement>('[data-question-id]')?.dataset.questionId };
    } else {
      const turnId = area.closest<HTMLElement>('[data-turn-id]')?.dataset.turnId ?? null;
      pending = { text: text.trim(), occurrence: occurrence(text), turnId, anchor: turnId ? { turn_id: turnId } : null };
    }
    place(range.getBoundingClientRect());
    visible = true;
  }

  function ask() {
    seen.mark('hint-select-passage');
    if (!pending) return;
    const { text, turnId, source, questionId, taskId, conceptId } = pending;
    visible = false;
    window.getSelection()?.removeAllRanges();
    learning.askAbout({ text, turnId, source, questionId, taskId, conceptId, scrollY: stageScroll() });
    requestAnimationFrame(() => document.getElementById('question-input')?.focus());
  }

  function close() {
    visible = false;
    target = null;
    confirmRemove = false;
  }

  /** A clicked highlight's note is written or changed in the Notes tab, in the same box as every note. */
  function editNote() {
    if (!target) return;
    const { id } = target;
    close();
    learning.showAnnotation(id, { edit: true });
  }

  /** The passage as a highlight would keep it: where it is, and which section it belongs to. */
  function passage(): NoteQuote | null {
    if (!pending) return null;
    const source: AnnotationSource | undefined =
      pending.unit && reader.source
        ? {
            source_id: reader.source.source_id,
            revision: reader.source.revision,
            unit_id: pending.unit,
            label: pending.source,
            ...(pending.unit.startsWith('page-') ? { page: Number(pending.unit.slice(5)) } : {}),
          }
        : undefined;
    // The host takes the section from the lesson, answer or exercise; a source passage belongs to the section being read.
    const conceptId = pending.conceptId || (pending.turnId && course.turn(pending.turnId)?.section_id) || course.viewingId;
    if (!conceptId) return null;
    return {
      concept_id: conceptId,
      passage: pending.text,
      ...(pending.occurrence ? { occurrence: pending.occurrence } : {}),
      ...(source ? { source } : pending.anchor),
    };
  }

  function highlight() {
    seen.mark('hint-select-passage');
    const quote = passage();
    if (!quote) return;
    close();
    window.getSelection()?.removeAllRanges();
    void learning.annotate({ kind: 'highlight', ...quote });
  }

  // Like Ask: the passage goes into the Notes box, where the note is written with formulas and images like any other.
  function note() {
    seen.mark('hint-select-passage');
    const quote = passage();
    if (!quote) return;
    close();
    window.getSelection()?.removeAllRanges();
    learning.notePassage(quote);
    requestAnimationFrame(() => document.getElementById('section-note')?.focus());
  }

  // Removing a highlight that carries a note asks first, in the toolbar itself.
  let confirmRemove = $state(false);

  function remove() {
    if (!target) return;
    const { id, note: text } = target;
    if (text && !confirmRemove) {
      confirmRemove = true;
      return;
    }
    close();
    void learning.removeAnnotation(id);
  }

  let settle: ReturnType<typeof setTimeout> | undefined;

  function onSelectionChange() {
    if (target) return;
    if (!window.getSelection()?.toString().trim()) {
      visible = false;
      return;
    }
    // Touch selections arrive through handle drags rather than mouseup, so offer the button once the selection settles.
    if (matchMedia('(pointer: coarse)').matches) {
      clearTimeout(settle);
      settle = setTimeout(capture, 450);
    }
  }

  function onMouseUp(event: MouseEvent) {
    // Clicks inside the toolbar are its own; a right-click opens the menu instead.
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('.pop'))) return;
    const point = { x: event.clientX, y: event.clientY, on: event.target };
    setTimeout(() => capture(point));
  }

  /** Copies the passage as the browser would, with the selection put back first in case the menu moved it. */
  function copy(range: Range) {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    if (!document.execCommand('copy')) void navigator.clipboard?.writeText(range.toString()).catch(() => {});
  }

  /**
   * A right-click on selected text in a lesson, answer, exercise or source offers what its toolbar does, and Copy; on
   * one of the learner's highlights, its note and removing it (ADR 0031). Elsewhere the browser's menu shows.
   */
  function onContextMenu(event: MouseEvent) {
    if (event.defaultPrevented || !host.offer.learn) return;
    const selection = window.getSelection();
    if (selection?.rangeCount && selection.toString().trim()) {
      const range = selection.getRangeAt(0).cloneRange();
      pending = null;
      capture();
      if (!visible || !pending) return;
      visible = false;
      const box = range.getBoundingClientRect();
      const keyboard = fromKeyboard(event);
      const opened = menu.show(
        {
          label: t("Selected passage"),
          items: [
            { label: t("Ask about this passage"), icon: AskIcon, run: ask },
            annotatable && { label: t("Highlight"), icon: HighlightIcon, run: highlight },
            annotatable && { label: t("Add note"), icon: NoteIcon, run: note },
            { label: t("Copy"), icon: CopyIcon, run: () => copy(range) },
          ],
        },
        keyboard ? { x: box.left, y: box.bottom + 4 } : { x: event.clientX, y: event.clientY },
        { keyboard },
      );
      if (opened) event.preventDefault();
      return;
    }
    const on = event.target instanceof Element ? event.target : null;
    const hit = !on?.closest('a, button, input, textarea, select, .citation') ? clickedHighlight(event.clientX, event.clientY) : null;
    if (!hit) return;
    visible = false;
    confirmRemove = false;
    target = hit.annotation;
    pending = null;
    place(hit.rect);
    const mark = hit.annotation;
    const opened = menu.show(
      {
        label: t("Your highlight"),
        items: [
          { label: mark.note ? t("Edit note") : t("Add note"), icon: NoteIcon, run: editNote },
          {
            label: t("Remove highlight"),
            icon: EraseIcon,
            danger: true,
            // A highlight carrying a note asks first, beside it, as its toolbar does.
            run: () => (mark.note ? ((target = mark), (confirmRemove = true), (visible = true)) : remove()),
          },
        ],
      },
      { x: event.clientX, y: event.clientY },
    );
    if (opened) event.preventDefault();
  }
</script>

<svelte:document
  oncontextmenu={onContextMenu}
  onmouseup={onMouseUp}
  ontouchend={() => setTimeout(capture, 50)}
  onkeyup={(e) => (e.key === 'Shift' || e.key.startsWith('Arrow')) && capture()}
  onkeydown={(e) => e.key === 'Escape' && visible && close()}
  onselectionchange={onSelectionChange}
/>
<!-- Scrolling moves the passage away from the toolbar, but a writing box scrolling its own text does not. -->
<svelte:window onscrollcapture={(e) => !(e.target instanceof Element && e.target.closest('.cm-editor')) && (visible = false)} />

{#if visible && target}
  <div bind:this={pop} class="pop popover bar" data-side={side} role="toolbar" aria-label={t("Your highlight")} style:left="{left}px" style:top="{top}px" style:--caret="{caret}px">
    {#if confirmRemove}
      <span class="asking">{t("Delete this note?")}</span>
      <!-- svelte-ignore a11y_autofocus -->
      <!-- The same question and buttons as InlineConfirm's in Notes; kept inline here, since a toolbar's buttons must not
           take the selection away (onpointerdown). -->
      <button class="btn btn-small btn-danger" autofocus onpointerdown={(e) => e.preventDefault()} onclick={remove} onkeydown={(e) => e.key === 'Escape' && (confirmRemove = false)}>{t("Delete")}</button>
      <button class="btn btn-quiet btn-small" onpointerdown={(e) => e.preventDefault()} onclick={() => (confirmRemove = false)}>{t("Cancel")}</button>
    {:else}
      <button class="btn btn-quiet btn-small" onpointerdown={(e) => e.preventDefault()} onclick={editNote}>
        <span class="icon passage-mark mine" aria-hidden="true"><Icon icon={Pencil} size={12} /></span>{target.note ? t("Edit note") : t("Add note")}
      </button>
      <button class="btn btn-quiet btn-small danger" onpointerdown={(e) => e.preventDefault()} onclick={remove}>
        <Icon icon={X} size={16} />{t("Remove highlight")}
      </button>
    {/if}
  </div>
{:else if visible}
  <div bind:this={pop} class="pop popover bar" data-side={side} role="toolbar" aria-label={t("Selected passage")} style:left="{left}px" style:top="{top}px" style:--caret="{caret}px">
    {#if annotatable}
      <button class="btn btn-quiet btn-small" onpointerdown={(e) => e.preventDefault()} onclick={highlight}>
        <span class="icon swatch" aria-hidden="true"></span>{t("Highlight")}
      </button>
      <button class="btn btn-quiet btn-small" onpointerdown={(e) => e.preventDefault()} onclick={note}>
        <span class="icon passage-mark mine" aria-hidden="true"><Icon icon={Pencil} size={12} /></span>{t("Note")}
      </button>
    {/if}
    <button class="btn btn-quiet btn-small" onpointerdown={(e) => e.preventDefault()} onclick={ask}>
      <span class="icon passage-mark"><Icon icon={QuestionMark} size={12} /></span>{t("Ask about this passage")}
    </button>
  </div>
{/if}

<style>
  .pop {
    animation: enter-pop var(--quick) var(--ease-out);
    position: fixed;
    z-index: 50;
    display: flex;
  }

  /* A small pointer from the toolbar to the passage it acts on. */
  .pop::after {
    content: '';
    position: absolute;
    left: calc(var(--caret) - 5px);
    width: 10px;
    height: 10px;
    border: 1px solid var(--rule-strong);
    background: var(--raised);
    rotate: 45deg;
  }

  .pop[data-side='above']::after {
    bottom: -6px;
    border-top: 0;
    border-left: 0;
  }

  .pop[data-side='below']::after {
    top: -6px;
    border-right: 0;
    border-bottom: 0;
  }

  .bar {
    align-items: center;
    padding: 0.2rem;
    gap: 0.1rem;
  }

  .bar > button {
    position: relative;
    z-index: 1;
  }

  /* The marks carry the colour; keep the passage actions legible on either sheet. */
  .bar > .btn-quiet:not(.danger) {
    color: var(--ink);
  }

  .bar > .asking {
    padding: 0 0.5rem 0 0.6rem;
    font-size: var(--step--1);
    color: var(--ink-soft);
    white-space: nowrap;
  }

  /* Removing a highlight deletes it: in red at rest too, so it reads apart from Add note. */
  .bar > button.danger {
    color: var(--danger);
  }

  .bar > button.danger:hover,
  .bar > button.danger:focus-visible {
    background: var(--danger-wash);
    color: var(--danger);
  }

  .bar > button + button::before {
    content: '';
    position: absolute;
    left: -0.1rem;
    top: 0.45rem;
    bottom: 0.45rem;
    width: 1px;
    background: var(--rule);
  }

  /* The same marks the margin uses for notes and questions, so each action shows what it leaves behind. */
  .icon {
    width: 1.15rem;
    height: 1.15rem;
  }

  .icon.swatch {
    width: 0.95rem;
    height: 0.95rem;
    border-radius: var(--radius-s);
    background: var(--mine-wash);
    box-shadow: inset 0 0 0 1px var(--mine);
  }
</style>
