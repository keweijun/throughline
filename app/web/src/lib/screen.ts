import type { Ref } from './reader.svelte';
import { mine } from './storage';

/**
 * What was on screen in a course, kept in this browser per course so a reload (or closing and reopening the page)
 * comes back to it: the place (Studio, Learn or Review), what that place showed, the side panel and where the reading
 * column was scrolled. It is a convenience of this browser, like drafts: nothing in the course records it, and a stored
 * screen that no longer fits the course (a section removed, a chat deleted) falls back to the place's default.
 */
export type Place = 'learn' | 'review' | 'studio';

/** A scroll offset of the reading column on one view, held by the lesson step or exercise at the top of the view, so
 * that content above it drawn at another height (a figure, a wider window) does not move the learner. */
export type ScrollSpot = { view: string; top: number; anchor?: string; within?: number };

export type Screen = {
  place: Place;
  /** Learn: the section or chapter page in the reading column; neither follows the learner's position. */
  section?: string | null;
  chapter?: string | null;
  review?: { tab: string; drill: string | null; sheet: string | null };
  /** Studio: the open chat. */
  thread?: string | null;
  panel?: { open: boolean; tab: string; source: Ref | null; list: boolean };
  /** The question thread open in Questions, while Questions is on screen. */
  question?: string | null;
  scroll?: ScrollSpot;
};

const key = (course: string) => `screen:${course}`;
const PLACES: Place[] = ['learn', 'review', 'studio'];

export function readScreen(course: string): Screen | null {
  try {
    const stored = JSON.parse(mine.get(key(course), 'local') ?? 'null');
    if (stored && typeof stored === 'object' && PLACES.includes(stored.place)) return stored as Screen;
    // Until 0.71 only the place was kept, under its own key.
    const place = mine.get(`place:${course}`, 'local');
    return place === 'studio' || place === 'review' ? { place } : null;
  } catch {
    // Without storage a reload opens Learn on the learner's position, as before.
    return null;
  }
}

export function saveScreen(course: string, screen: Screen) {
  try {
    mine.set(key(course), JSON.stringify(screen), 'local');
    mine.set(`place:${course}`, null, 'local');
  } catch {
    // The screen is a convenience; nothing is lost without it.
  }
}

/** What can hold a scroll offset: blocks of the page that keep their id across reloads (a lesson step, the exercises,
 * one exercise, a sheet). */
const ANCHORS = ['section#practice', 'section.lesson[id^="turn-"]', 'article.exercise[id^="exercise-"]', 'h2[id^="sheet-"]']
  .map((s) => `#main ${s}`)
  .join(', ');

/** Where the stage is scrolled on `view`: the last anchor in document order that starts at or above the top of the view
 * (so the innermost one holding it), and how far past its start the view begins. */
export function spotOf(stage: HTMLElement, view: string): ScrollSpot {
  const spot: ScrollSpot = { view, top: Math.round(stage.scrollTop) };
  const edge = stage.getBoundingClientRect().top;
  for (const element of stage.querySelectorAll<HTMLElement>(ANCHORS)) {
    const box = element.getBoundingClientRect();
    const at = box.top - edge;
    // Something folded away measures nothing and would hold the offset at the top of the view.
    if (at > 1 || !box.height) continue;
    spot.anchor = element.id;
    spot.within = Math.round(-at);
  }
  return spot;
}

/** Scrolls the stage back to a spot: past its anchor when the page has it, else to the same offset. */
export function scrollToSpot(stage: HTMLElement, spot: ScrollSpot) {
  const anchor = spot.anchor ? document.getElementById(spot.anchor) : null;
  const top =
    anchor && stage.contains(anchor) && anchor.offsetHeight
      ? stage.scrollTop + anchor.getBoundingClientRect().top - stage.getBoundingClientRect().top + (spot.within ?? 0)
      : spot.top;
  if (Math.abs(stage.scrollTop - top) > 1) stage.scrollTo({ top, behavior: 'instant' });
}
