// Today's drafts (web/src/lib/store.svelte.ts `Drafts`): what the learner has written in a box and not sent, kept per
// course in local storage so it survives moving between places, reloads and closing the browser. The library page's
// Studio keeps its drafts apart from every course's. A course is named by its key (live.key).

import type { ChipRange } from './editor';
import { mine } from './storage';

/** Drafts of the library page, and of Studio before a course exists, kept apart from every course's. */
const LIBRARY_DRAFTS = 'library';

function readDrafts(scope: string): Record<string, string> {
  try {
    const stored = JSON.parse(mine.get(`drafts:${scope}`, 'local') ?? '{}');
    return stored && typeof stored === 'object' ? stored : {};
  } catch {
    return {};
  }
}

class Drafts {
  /** The open course's key; null on the library before a course is open. */
  #course = $state<string | null>(null);
  /** This tab's copy of each scope's drafts, read when the scope is opened. */
  #values = $state<Record<string, Record<string, string>>>({ [LIBRARY_DRAFTS]: readDrafts(LIBRARY_DRAFTS) });

  /** Shows the drafts of a course, or with null only the library's. */
  open(course: string | null) {
    this.#course = course;
    const scope = this.#scope('');
    if (!(scope in this.#values)) this.#values[scope] = readDrafts(scope);
  }

  #scope(key: string) {
    return key.replace(/^(images|chips):/, '').startsWith('studio:library:') || !this.#course ? LIBRARY_DRAFTS : `course:${this.#course}`;
  }

  /** Changes the drafts of `course`, which may no longer be the open one. */
  of(course: string | null, change: () => void) {
    const open = this.#course;
    this.#course = course;
    try {
      change();
    } finally {
      this.#course = open;
    }
  }

  get(key: string): string {
    return this.#values[this.#scope(key)]?.[key] ?? '';
  }

  /** The images attached to a draft, by name; kept beside its text under `images:<key>`. */
  images(key: string): string[] {
    try {
      const names = JSON.parse(this.get(`images:${key}`) || '[]');
      return Array.isArray(names) ? names : [];
    } catch {
      return [];
    }
  }

  setImages(key: string, names: string[]) {
    this.set(`images:${key}`, names.length ? JSON.stringify(names) : '');
  }

  /** The skills and files named in a draft, kept beside its text under `chips:<key>`, so they still name them later. */
  chips(key: string): ChipRange[] {
    try {
      const chips = JSON.parse(this.get(`chips:${key}`) || '[]');
      return Array.isArray(chips) ? chips.filter((c) => typeof c?.from === 'number' && typeof c.to === 'number' && c.chip?.path) : [];
    } catch {
      return [];
    }
  }

  setChips(key: string, chips: ChipRange[]) {
    this.set(`chips:${key}`, chips.length ? JSON.stringify(chips) : '');
  }

  set(key: string, value: string) {
    if (value === this.get(key)) return;
    const scope = this.#scope(key);
    const values = (this.#values[scope] ??= {});
    if (value) values[key] = value;
    else delete values[key];
    // Another tab may have saved drafts since this one read them, so change the stored drafts, not this tab's copy.
    const stored = readDrafts(scope);
    if (value) stored[key] = value;
    else delete stored[key];
    try {
      mine.set(`drafts:${scope}`, JSON.stringify(stored), 'local');
    } catch {
      // The draft still lives for this page.
    }
  }
}

export const drafts = new Drafts();
