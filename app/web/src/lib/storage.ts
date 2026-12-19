/**
 * Throughline's browser storage: the one place the page reads and writes localStorage and sessionStorage (ADR 0002,
 * amended 2026-12-20). The pre-paint script in `index.html` is the only other reader, for the theme before styles load.
 *
 * Web storage belongs to the origin, not to a path, and Throughline Online shares its origin with other applications
 * (OmniKG on learn.cs.tsinghua.edu.cn). So every key Throughline owns starts with `throughline:`, and nothing here
 * touches another key:
 *
 * - `throughline:<name>`: a preference of this browser (theme, palette, reading size, language, panel width, whether
 *   the route or sidebar is folded, notifications). It outlives a change of account.
 * - `throughline:account:<name>`: the learner's own data (drafts, where they were, the review scope, a Studio hand-off).
 *   A host with accounts removes it with `clearAccount()` when the account changes; locally nothing ever clears it.
 *
 * Learners' keys from before 1.1.3, under their bare names, are moved once (`throughline:moved-core`). The flag is the
 * core's own: Throughline Online moves its own keys first and marks that with `throughline:moved`, which must not stop
 * this move.
 */

export const PREFIX = 'throughline:';
const ACCOUNT = PREFIX + 'account:';
const MOVED = PREFIX + 'moved-core';

type Area = 'local' | 'session';
const area = (where: Area): Storage => (where === 'local' ? localStorage : sessionStorage);

function read(where: Area, key: string): string | null {
  try {
    return area(where).getItem(key);
  } catch {
    return null; // Storage can be unavailable (a private window, blocked site data); everything works without it.
  }
}

function write(where: Area, key: string, value: string | null) {
  try {
    if (value === null) area(where).removeItem(key);
    else area(where).setItem(key, value);
  } catch {
    // The choice still holds for this visit.
  }
}

function keys(where: Area): string[] {
  try {
    const store = area(where);
    return Array.from({ length: store.length }, (_, i) => store.key(i)).filter((k): k is string => k !== null);
  } catch {
    return [];
  }
}

// ---- moving keys from before 1.1.3 ----------------------------------------------------------------------------------

/** Preferences under bare names that another application on the origin may also use: copied, left in place. */
const SHARED_PREFERENCES = ['theme', 'palette', 'reading', 'language'];
/** Preferences under bare names only Throughline used: moved. */
const OWN_PREFERENCES = ['panel-width', 'route-folded', 'sidebar-expanded', 'notify'];
/** The learner's data under bare names, by where it was kept. */
const ACCOUNT_KEYS: Record<Area, RegExp> = {
  local: /^(drafts:|screen:|place:|review-scope:)/,
  session: /^(studio-handoff|library-done|updated-to)$/,
};

let moved = false;

/** Moves this browser's keys from before 1.1.3 under `throughline:`, once. Runs before any read or write here. */
function move() {
  if (moved) return;
  moved = true;
  if (read('local', MOVED)) return;
  for (const name of SHARED_PREFERENCES) {
    const value = read('local', name);
    if (value !== null && read('local', PREFIX + name) === null) write('local', PREFIX + name, value);
  }
  for (const name of OWN_PREFERENCES) {
    const value = read('local', name);
    if (value === null) continue;
    if (read('local', PREFIX + name) === null) write('local', PREFIX + name, value);
    write('local', name, null);
  }
  for (const where of ['local', 'session'] as Area[]) {
    for (const key of keys(where).filter((k) => ACCOUNT_KEYS[where].test(k))) {
      const value = read(where, key);
      if (value !== null && read(where, ACCOUNT + key) === null) write(where, ACCOUNT + key, value);
      write(where, key, null);
    }
  }
  write('local', MOVED, '1');
}

// ---- the API --------------------------------------------------------------------------------------------------------

/** A preference of this browser, under `throughline:<name>`. `null` removes it. */
export const pref = {
  get(name: string): string | null {
    move();
    return read('local', PREFIX + name);
  },
  set(name: string, value: string | null) {
    move();
    write('local', PREFIX + name, value);
  },
};

/** The learner's own data under `throughline:account:<name>`, in local storage (kept across visits) or session storage
 * (this tab only). `null` removes it. */
export const mine = {
  get(name: string, where: Area): string | null {
    move();
    return read(where, ACCOUNT + name);
  },
  set(name: string, value: string | null, where: Area) {
    move();
    write(where, ACCOUNT + name, value);
  },
};

/** Removes every `throughline:account:` key from both storages: for a host whose account changed. Preferences stay. */
export function clearAccount() {
  move();
  for (const where of ['local', 'session'] as Area[]) for (const key of keys(where)) if (key.startsWith(ACCOUNT)) write(where, key, null);
}

/** For tests: forget that the move ran in this page. */
export function resetForTests() {
  moved = false;
}
