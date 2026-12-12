import { app } from './store.svelte';
import { annotationPassage, highlights } from './highlight';
import { PASSAGE_AREAS } from './markdown';
import type { Annotation } from './types';

/**
 * Passage areas (ADR 0029): teaching text the learner can select to ask about, and, when it has a fixed place to come
 * back to, highlight and note. A component showing such text puts `use:passage` on the element around it; the selection
 * toolbar (`SelectionAsk`) reads the area from there, and the action paints the learner's highlights in it. Lessons and
 * sources predate this and keep their own painting (margin marks, page text layers), but follow the same rule.
 */

/** Where a highlight in the area is kept: exactly one of these on the annotation. */
export type PassageAnchor = { turn_id: string } | { task_id: string } | { key_points: true } | { sheet_id: string };

export type PassageArea = {
  /** The section a highlight or question here is filed under. */
  section?: string;
  /** Null for text that can only be asked about: there is nothing that would keep a highlight. */
  anchor: PassageAnchor | null;
  /** False keeps an anchored area ask-only, such as a check question answered once. */
  highlight?: boolean;
};

export { PASSAGE_AREAS };

export const canHighlight = (area: PassageArea) => !!area.anchor && area.highlight !== false;

export function areaOf(element: HTMLElement): PassageArea | null {
  try {
    return element.dataset.passage ? (JSON.parse(element.dataset.passage) as PassageArea) : null;
  } catch {
    return null;
  }
}

/** Whether an annotation was made in an area with this anchor. */
export function anchoredIn(a: Annotation, area: PassageArea) {
  const anchor = area.anchor;
  if (!anchor) return false;
  if ('turn_id' in anchor) return a.turn_id === anchor.turn_id;
  if ('task_id' in anchor) return a.task_id === anchor.task_id;
  if ('sheet_id' in anchor) return a.sheet_id === anchor.sheet_id;
  return !!a.key_points && a.concept_id === area.section;
}

export function passage(node: HTMLElement, area: PassageArea) {
  let current = $state(area);
  node.dataset.passage = JSON.stringify(area);
  const painter = highlights(node, { passages: [] });
  const stop = $effect.root(() => {
    $effect(() => {
      const shown = canHighlight(current) ? (app.state?.annotations ?? []).filter((a) => anchoredIn(a, current)).map(annotationPassage) : [];
      painter.update({ passages: shown });
    });
  });
  return {
    update(next: PassageArea) {
      if (JSON.stringify(next) === node.dataset.passage) return;
      node.dataset.passage = JSON.stringify(next);
      current = next;
    },
    destroy() {
      stop();
      painter.destroy();
      delete node.dataset.passage;
    },
  };
}
