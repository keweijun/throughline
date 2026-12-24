// Records of a course in the shape the old format stored them, read from and written to the new tables through the
// converter's mappings. Ported operations work on these shapes, which keeps prompts and teaching logic identical to
// the Python app's while the storage underneath is real tables. A lane that moves an operation to plain column reads
// can do so record by record.

import type { Db, Value } from '../platform/db';
import { pyDumps, type Doc } from '../db/record';
import { join } from '../db/record';
import { MAPPINGS, INTERACTION, type Documents, type Mapping, type Writer, readLesson, readPlan, readReading, readTurn, inflateText, deflateText, sectionFingerprints } from '../convert/mappings';

const byNamespace = new Map<string, Mapping>();
for (const mapping of MAPPINGS) for (const namespace of mapping.namespaces) byNamespace.set(namespace, mapping);

/** Child tables a namespace's record owns, by their parent-key column: rows the new version no longer has are deleted. */
const CHILDREN: Record<string, [string, string][]> = {
  lessons: [
    ['lesson_step_checks', 'lesson_id'],
    ['lesson_steps', 'lesson_id'],
  ],
  streams: [['turn_attempts', 'turn_id']],
};

/** Tables the course plan (curriculum/model) fills whole: rows a new plan no longer has are deleted. */
const PLAN_TABLES = ['coverage', 'section_exercises', 'section_refs', 'section_plans', 'sections', 'chapters'];

const primaryKeys = new Map<string, string[]>();
function primaryKey(db: Db, table: string): string[] {
  let found = primaryKeys.get(table);
  if (!found) {
    found = db
      .all<{ name: string; pk: number }>(`SELECT name, pk FROM pragma_table_info('${table}') WHERE pk > 0 ORDER BY pk`)
      .map((c) => c.name);
    primaryKeys.set(table, found);
  }
  return found;
}

/** Inserts or updates rows. An update that changes nothing is skipped, so it records no change for the live copy. */
function upsertWriter(db: Db, written: Map<string, Set<string>>): Writer {
  return {
    insert(table, values) {
      const columns = Object.keys(values);
      const pk = primaryKey(db, table);
      const others = columns.filter((c) => !pk.includes(c));
      const update = others.length
        ? `DO UPDATE SET ${others.map((c) => `${c} = excluded.${c}`).join(', ')} WHERE ${others.map((c) => `${c} IS NOT excluded.${c}`).join(' OR ')}`
        : 'DO NOTHING';
      db.run(
        `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')}) ON CONFLICT (${pk.join(', ')}) ${update}`,
        ...columns.map((c) => (values[c] === undefined ? null : values[c])),
      );
      const keys = written.get(table) ?? new Set<string>();
      keys.add(JSON.stringify(pk.map((c) => values[c])));
      written.set(table, keys);
    },
  };
}

export class Records {
  constructor(readonly db: Db) {}

  /** Stores a record of an old namespace, replacing the one with that key. */
  put<T>(namespace: string, key: string, doc: T, related: Documents = new Map()): T {
    const mapping = byNamespace.get(namespace);
    if (!mapping) throw new Error(`Unknown namespace ${namespace}`);
    const written = new Map<string, Set<string>>();
    if (namespace === 'curriculum' && key === 'model') related = new Map([...related, ['~sections', this.sectionStamps()]]);
    // `related`: documents of other namespaces a mapping reads while writing (a page reading's figures).
    mapping.write(upsertWriter(this.db, written), namespace, key, mapping.raw ? pyDumps(doc) : doc, related);
    if (namespace === 'curriculum' && written.get('course_settings')?.has('["~curriculum"]')) {
      for (const table of PLAN_TABLES) {
        const pk = primaryKey(this.db, table);
        const kept = written.get(table) ?? new Set();
        for (const row of this.db.all<Record<string, Value>>(`SELECT ${pk.join(', ')} FROM ${table}`)) {
          if (!kept.has(JSON.stringify(pk.map((c) => row[c])))) this.db.run(`DELETE FROM ${table} WHERE ${pk.map((c) => `${c} = ?`).join(' AND ')}`, ...pk.map((c) => row[c]));
        }
      }
    }
    for (const [table, column] of CHILDREN[namespace] ?? []) {
      const pk = primaryKey(this.db, table);
      const kept = written.get(table) ?? new Set();
      for (const row of this.db.all<Record<string, Value>>(`SELECT ${pk.join(', ')} FROM ${table} WHERE ${column} = ?`, key)) {
        const id = JSON.stringify(pk.map((c) => row[c]));
        if (!kept.has(id)) this.db.run(`DELETE FROM ${table} WHERE ${pk.map((c) => `${c} = ?`).join(' AND ')}`, ...pk.map((c) => row[c]));
      }
    }
    return doc;
  }

  /** Each stored section's fingerprint and updated_at, for a plan write to keep the stamps of sections it leaves as
   * they were. */
  private sectionStamps(): Map<string, unknown> {
    const stamps = new Map<string, unknown>();
    const head = this.setting<Doc>('~curriculum');
    if (!head) return stamps;
    const fingerprints = sectionFingerprints(readPlan(this.db, head));
    for (const row of this.db.all<{ id: string; updated_at: number }>('SELECT id, updated_at FROM sections'))
      stamps.set(row.id, { fingerprint: fingerprints.get(row.id), updated_at: row.updated_at });
    return stamps;
  }

  /** Every record of a namespace, by key. Reads whole tables: for small namespaces. */
  all(namespace: string): Map<string, unknown> {
    const mapping = byNamespace.get(namespace)!;
    const found = mapping.read(this.db, namespace);
    if (mapping.raw) for (const [k, v] of found) found.set(k, JSON.parse(v as string));
    return found;
  }

  /** Every record of a namespace, ordered by key as the old store listed them. */
  list<T = Doc>(namespace: string): T[] {
    return [...this.all(namespace).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v as T);
  }

  setting<T = Doc>(key: string): T | null {
    const row = this.db.get<{ value: string }>('SELECT value FROM course_settings WHERE key = ?', key);
    return row ? (JSON.parse(row.value) as T) : null;
  }

  putSetting<T>(key: string, value: T): T {
    this.put('course', key, value);
    return value;
  }

  record<T = Doc>(kind: string, id: string): T | null {
    const row = this.db.get<{ value: string }>('SELECT value FROM records WHERE kind = ? AND id = ?', kind, id);
    return row ? (JSON.parse(row.value) as T) : null;
  }

  putRecord<T>(kind: string, id: string, value: T): T {
    this.put(kind, id, value);
    return value;
  }

  records<T = Doc>(kind: string): T[] {
    return this.db.all<{ value: string }>('SELECT value FROM records WHERE kind = ? ORDER BY id', kind).map((r) => JSON.parse(r.value) as T);
  }

  /** One preparation job's frozen payload (snapshot and content), or null. */
  payload(jobId: string): Doc | null {
    const row = this.db.get<{ payload: Uint8Array }>('SELECT payload FROM preparation_payloads WHERE job_id = ?', jobId);
    return row ? (JSON.parse(inflateText(row.payload)) as Doc) : null;
  }

  /** One page reading as the old format stored it, or null. */
  reading(sourceId: string, revision: string, page: number): Doc | null {
    const row = this.db.get<Record<string, Value>>('SELECT * FROM page_readings WHERE source_id = ? AND revision = ? AND page = ?', sourceId, revision, page);
    return row ? readReading(this.db, row) : null;
  }

  // ---- turns ----

  /** A turn without its prompt snapshots, or null. */
  turn(id: string): Doc | null {
    const row = this.db.get<Record<string, Value>>('SELECT * FROM turns WHERE id = ?', id);
    if (!row) return null;
    const texts = this.db.get<Record<string, Value>>('SELECT * FROM turn_texts WHERE turn_id = ?', id) ?? undefined;
    const attempts = this.db.all<Record<string, Value>>('SELECT * FROM turn_attempts WHERE turn_id = ? ORDER BY position', id);
    return readTurn(row, texts, attempts);
  }

  /** A turn with its prompt snapshots (streaming.load), or null. */
  turnWithSnapshots(id: string): Doc | null {
    const turn = this.turn(id);
    if (!turn) return null;
    const cold = this.db.get<{ snapshot: Uint8Array }>('SELECT snapshot FROM turn_snapshots WHERE turn_id = ? AND slot = -1', id);
    if (cold) {
      const value = JSON.parse(inflateText(cold.snapshot)) as Doc;
      if ('prompt_snapshot' in value) turn.prompt_snapshot = value.prompt_snapshot;
      const attempts = (turn.attempts as Doc[] | undefined) ?? [];
      ((value.attempts as unknown[]) ?? []).forEach((snapshot, i) => {
        if (attempts[i]) attempts[i].prompt_snapshot = snapshot;
      });
    }
    return turn;
  }

  /** Stores a turn (streaming.save): with its snapshots when it was read with them. */
  saveTurn(turn: Doc): Doc {
    const attempts = (turn.attempts as Doc[] | undefined) ?? [];
    const slim: Doc = {};
    for (const [k, v] of Object.entries(turn)) if (k !== 'prompt_snapshot') slim[k] = v;
    if ('attempts' in turn) slim.attempts = attempts.map((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'prompt_snapshot')));
    if ('prompt_snapshot' in turn || attempts.some((a) => 'prompt_snapshot' in a)) {
      const cold: Doc = { id: turn.id, attempts: attempts.map((a) => a.prompt_snapshot ?? null) };
      if ('prompt_snapshot' in turn) cold.prompt_snapshot = turn.prompt_snapshot;
      this.db.run(
        'INSERT INTO turn_snapshots (turn_id, slot, snapshot) VALUES (?, -1, ?) ON CONFLICT (turn_id, slot) DO UPDATE SET snapshot = excluded.snapshot',
        turn.id as string,
        deflateText(pyDumps(cold)),
      );
    }
    this.put('streams', turn.id as string, slim);
    return turn;
  }

  /** Each turn's identity, channel, section and status, oldest first (stream.summaries brief). */
  briefTurns(): BriefTurn[] {
    return this.db
      .all<BriefTurn & { section_id: string }>('SELECT id, channel, section_id, status, attempt, chapter_id, started_at, revealed_at FROM turns ORDER BY started_at')
      .map((t) => ({ ...t, concept_id: t.section_id }));
  }

  // ---- lessons ----

  lesson(id: string): Doc | null {
    const row = this.db.get<Record<string, Value>>('SELECT * FROM lessons WHERE id = ?', id);
    if (!row) return null;
    return readLesson(row, this.db.all('SELECT * FROM lesson_steps WHERE lesson_id = ? ORDER BY position', id), this.checks('WHERE lesson_id = ?', id));
  }

  /** Lessons, oldest first; of one section when given. */
  lessons(sectionId?: string): Doc[] {
    const rows = sectionId
      ? this.db.all<Record<string, Value>>('SELECT * FROM lessons WHERE section_id = ? ORDER BY created_at, id', sectionId)
      : this.db.all<Record<string, Value>>('SELECT * FROM lessons ORDER BY created_at, id');
    const checks = this.checks('');
    const steps = new Map<string, Record<string, Value>[]>();
    for (const s of this.db.all<Record<string, Value>>('SELECT * FROM lesson_steps ORDER BY lesson_id, position')) {
      const list = steps.get(s.lesson_id as string) ?? [];
      list.push(s);
      steps.set(s.lesson_id as string, list);
    }
    return rows.map((row) => readLesson(row, steps.get(row.id as string) ?? [], checks));
  }

  private checks(where: string, ...params: Value[]): Map<string, unknown> {
    return new Map(
      this.db
        .all<{ lesson_id: string; position: number; check_q: string }>(`SELECT * FROM lesson_step_checks ${where}`, ...params)
        .map((r) => [`${r.lesson_id}\n${r.position}`, JSON.parse(r.check_q)]),
    );
  }

  saveLesson(lesson: Doc): Doc {
    return this.put('lessons', lesson.id as string, lesson);
  }

  /** Deletes a lesson with its steps and checks (their rows cascade). */
  deleteLesson(id: string): void {
    this.db.run('DELETE FROM lessons WHERE id = ?', id);
  }

  // ---- interactions ----

  interaction(id: string): Doc | null {
    const row = this.db.get<Record<string, Value>>('SELECT * FROM interactions WHERE id = ?', id);
    return row ? join(row, INTERACTION, {}, { id }) : null;
  }

  /** The `limit` latest interactions, oldest first, ordered as the old store ordered them: by (sequence, id). */
  recentInteractions(limit: number): Doc[] {
    if (!limit) return [];
    const ids = this.db
      .all<{ id: string }>('SELECT id FROM interactions ORDER BY sequence DESC, id DESC LIMIT ?', limit)
      .map((r) => r.id)
      .reverse();
    return ids.map((id) => this.interaction(id)!);
  }

  maxSequence(): number {
    return Number(this.db.get<{ s: number | null }>('SELECT max(sequence) AS s FROM interactions')?.s ?? 0);
  }

}

export type BriefTurn = {
  id: string;
  channel: string;
  concept_id: string;
  status: string;
  attempt: number;
  chapter_id: string | null;
  started_at: number;
  revealed_at: number | null;
};

export class OperationError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
