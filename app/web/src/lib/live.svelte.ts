// The page's live copy of one course: every live table the server sends, kept row by row, and the stream that keeps
// it current (app/core/live/copy.ts is the server side).
//
// Conventions:
// - A table joins the copy generically: GET /live sends {seq, tables: {name: {columns, rows}}}; each row becomes an
//   object by column name and is kept in a SvelteMap per table, keyed by the JSON of its primary key (KEYS, which
//   mirrors core/db/schema.ts LIVE). A table the page has no view of yet is kept all the same, so a later view only
//   reads it: `live.rows('exercises')`, `live.get('exercises', id)`.
// - Changes arrive on one EventSource: `rows` (apply each in order, skipping seq <= ours; a null row is a delete),
//   `delta` (streamed text, handed to `onDelta` listeners), `reset` (load /live again). A dropped stream reconnects
//   with after=seq, so it resumes where the copy is.
// - Rows are replaced whole, never mutated: a view compares or keeps them by identity. Optimistic edits (lib/course)
//   write rows here too, through `Edit`, which can put back what it replaced.
import { SvelteMap } from 'svelte/reactivity';
import { site } from './base';

export type Row = Record<string, unknown>;
type Table = { columns: string[]; rows: unknown[][] };
type FirstLoad = { key: string; seq: number; tables: Record<string, Table> };
type RowChange = { seq: number; table: string; key: unknown[]; row: unknown[] | null };
export type Delta = { turn: string; attempt: number; sequence: number; text: string };

/** The live tables (core/db/schema.ts LIVE), whose maps exist from the start. A map made inside a $derived would
 * belong to it, and that derived would not see its changes. */
const TABLES = [
  'course_settings', 'chapters', 'sections', 'sources', 'source_revisions', 'turns', 'lessons', 'lesson_steps', 'interactions',
  'exercises', 'practice_jobs', 'evidence', 'side_questions', 'side_question_replies', 'annotations', 'memory_entries',
  'memory_requests', 'key_points', 'chapter_sheets', 'review_sets', 'review_warm_ups', 'drill_sessions', 'drill_turns', 'sheets',
  'handoffs', 'course_changes', 'chapter_builds', 'preparation_jobs', 'deferred_explanations',
];

/** Primary-key columns of the live tables (core/db/schema.ts LIVE). A table missing here is keyed by `id`. */
const KEYS: Record<string, string[]> = {
  course_settings: ['key'],
  source_revisions: ['source_id', 'revision'],
  lesson_steps: ['lesson_id', 'position'],
  side_question_replies: ['question_id', 'position'],
  key_points: ['section_id'],
  chapter_sheets: ['chapter_id'],
  review_warm_ups: ['section_id'],
  drill_turns: ['session_id', 'position'],
  chapter_builds: ['chapter_id'],
};
const keyColumns = (table: string) => KEYS[table] ?? ['id'];

export class Live {
  key = $state<string | null>(null);
  /** The seq of the last change the copy holds. */
  seq = 0;
  loaded = $state(false);
  connection = $state<'connecting' | 'live' | 'reconnecting'>('connecting');
  error = $state<string | null>(null);

  #tables = new Map<string, SvelteMap<string, Row>>(TABLES.map((name) => [name, new SvelteMap()]));
  #columns = new Map<string, string[]>();
  #source: EventSource | null = null;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #waiting: { seq: number; resolve: () => void }[] = [];
  #rowListeners = new Set<(table: string, row: Row | null, before: Row | undefined) => void>();
  #deltaListeners = new Set<(delta: Delta) => void>();

  /** A table's rows by key. The map exists before the table arrives, so views can read it at once; a table the
   * server adds later than TABLES gets its map from the first load, outside any view. */
  rows(table: string): SvelteMap<string, Row> {
    let rows = this.#tables.get(table);
    if (!rows) this.#tables.set(table, (rows = new SvelteMap()));
    return rows;
  }

  /** The key a row is kept under: the JSON of its primary-key values. */
  keyOf(table: string, row: Row): string {
    return JSON.stringify(keyColumns(table).map((c) => row[c] ?? null));
  }

  get(table: string, ...key: unknown[]): Row | undefined {
    return this.rows(table).get(JSON.stringify(key));
  }

  /** Called for every row the server changes, after the copy has it. */
  onRow(listener: (table: string, row: Row | null, before: Row | undefined) => void) {
    this.#rowListeners.add(listener);
    return () => this.#rowListeners.delete(listener);
  }

  onDelta(listener: (delta: Delta) => void) {
    this.#deltaListeners.add(listener);
    return () => this.#deltaListeners.delete(listener);
  }

  /** Opens a course: one GET /live, then the event stream. */
  async open(key: string): Promise<void> {
    this.close();
    this.loaded = false;
    this.key = key;
    await this.#load();
    if (this.key === key) this.#connect();
  }

  close() {
    this.#source?.close();
    this.#source = null;
    clearTimeout(this.#retry);
  }

  /** Drops the open course completely (used when the open course is deleted from the library). */
  reset() {
    this.close();
    this.key = null;
    this.seq = 0;
    this.loaded = false;
    this.connection = 'connecting';
    this.error = null;
    for (const rows of this.#tables.values()) rows.clear();
  }

  /** Resolves once the copy holds the change at `seq` (an action's answer names it). */
  waitFor(seq: number, timeout = 15000): Promise<void> {
    if (this.seq >= seq) return Promise.resolve();
    return new Promise((resolve) => {
      const entry = { seq, resolve };
      this.#waiting.push(entry);
      setTimeout(() => {
        this.#waiting = this.#waiting.filter((w) => w !== entry);
        resolve();
      }, timeout);
    });
  }

  async #load() {
    const key = this.key!;
    const response = await fetch(site(`/api/courses/${encodeURIComponent(key)}/live`));
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string | { message?: string } };
      const message = typeof data.error === 'string' ? data.error : data.error?.message;
      throw new Error(message ?? `Request failed (${response.status})`);
    }
    const first = (await response.json()) as FirstLoad;
    if (this.key !== key) return; // another course was opened meanwhile
    for (const [name, table] of Object.entries(first.tables)) {
      this.#columns.set(name, table.columns);
      const rows = this.rows(name);
      const fresh = new Map<string, Row>();
      for (const values of table.rows) {
        const row = this.#object(name, values);
        fresh.set(this.keyOf(name, row), row);
      }
      // A reload replaces the table; an unchanged copy keeps its maps, so views read the same objects.
      for (const key of [...rows.keys()]) if (!fresh.has(key)) rows.delete(key);
      for (const [key, row] of fresh) rows.set(key, row);
    }
    this.seq = first.seq;
    this.loaded = true;
    this.#settle();
  }

  #object(table: string, values: unknown[]): Row {
    const columns = this.#columns.get(table) ?? [];
    const row: Row = {};
    columns.forEach((c, i) => (row[c] = values[i]));
    return row;
  }

  #connect() {
    const key = this.key;
    if (!key) return;
    this.#source?.close();
    const source = new EventSource(site(`/api/courses/${encodeURIComponent(key)}/events?after=${this.seq}`));
    this.#source = source;
    source.onopen = () => (this.connection = 'live');
    source.addEventListener('rows', (event) => this.#apply(JSON.parse((event as MessageEvent).data) as RowChange[]));
    source.addEventListener('delta', (event) => {
      const delta = JSON.parse((event as MessageEvent).data) as Delta;
      for (const listener of this.#deltaListeners) listener(delta);
    });
    source.addEventListener('reset', () => {
      void this.#load().catch((e) => (this.error = (e as Error).message));
    });
    // The browser would reconnect with the first `after`; reconnect here with the copy's own seq instead.
    source.onerror = () => {
      source.close();
      if (this.#source !== source) return;
      this.connection = 'reconnecting';
      this.#retry = setTimeout(() => this.#connect(), 1000);
    };
  }

  #apply(changes: RowChange[]) {
    for (const change of changes) {
      if (change.seq <= this.seq) continue;
      const rows = this.rows(change.table);
      const key = JSON.stringify(change.key);
      const before = rows.get(key);
      const row = change.row ? this.#object(change.table, change.row) : null;
      if (row) rows.set(key, row);
      else rows.delete(key);
      this.seq = change.seq;
      for (const listener of this.#rowListeners) listener(change.table, row, before);
    }
    this.#settle();
  }

  #settle() {
    const done = this.#waiting.filter((w) => w.seq <= this.seq);
    this.#waiting = this.#waiting.filter((w) => w.seq > this.seq);
    for (const w of done) w.resolve();
  }
}

/**
 * An optimistic change: rows written into the copy before the server has them. `settle()` puts back what each row
 * replaced, but only where the row is still the one this edit wrote: once the server's rows have arrived (the action is
 * confirmed) they have replaced every row the server changed, and whatever is left was only ever a guess.
 */
export class Edit {
  #written: { table: string; key: string; mine: Row; before: Row | undefined }[] = [];
  constructor(private live: Live) {}

  put(table: string, row: Row) {
    const key = this.live.keyOf(table, row);
    const rows = this.live.rows(table);
    this.#written.push({ table, key, mine: row, before: rows.get(key) });
    rows.set(key, row);
  }

  /** Changes some fields of an existing row; nothing when there is none. */
  update(table: string, row: Row | undefined, fields: Row) {
    if (row) this.put(table, { ...row, ...fields });
  }

  settle() {
    for (const { table, key, mine, before } of this.#written.reverse()) {
      const rows = this.live.rows(table);
      if (rows.get(key) !== mine) continue;
      if (before) rows.set(key, before);
      else rows.delete(key);
    }
    this.#written = [];
  }
}

export const live = new Live();
