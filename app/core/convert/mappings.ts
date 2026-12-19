// How each namespace of the old format (format 7) maps to rows, and how its documents are rebuilt from those rows.
// convert.ts writes every document through `write` and verifies every one through `read`, which must give back the
// original JSON.

import { exerciseColumns } from '../course/exercises';
import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';
import type { Db, Value } from '../platform/db';
import { type Doc, type FieldSpec, bool, derived, external, int, join, json, real, same, split, text } from '../db/record';

export interface Writer {
  insert(table: string, values: Record<string, Value>): void;
}

/** The old course's documents, by namespace then key, already parsed. */
export type Documents = Map<string, Map<string, unknown>>;

export interface Mapping {
  namespaces: string[];
  /** Stores documents as their original text (deflated) and rebuilds that text: such namespaces are never parsed, and
   * `doc` and `read`'s values are the stored strings. */
  raw?: boolean;
  write(w: Writer, namespace: string, key: string, doc: unknown, all: Documents): void;
  /** Every document of `namespace` rebuilt from the database, by old key. */
  read(db: Db, namespace: string): Map<string, unknown>;
}

type Row = Record<string, Value>;
const isDoc = (value: unknown): value is Doc => typeof value === 'object' && value !== null && !Array.isArray(value);
const asDoc = (value: unknown, where: string): Doc => {
  if (!isDoc(value)) throw new Error(`${where} is not a JSON object`);
  return value;
};
const parse = (value: Value | undefined): unknown => (value === null || value === undefined ? undefined : JSON.parse(value as string));
const encodeJson = (doc: Doc, field: string): string | null => (field in doc ? JSON.stringify(doc[field]) : null);


/** A list element that should be an object but is not (seen in no real course, but kept): stored as {"~value": x}. */
const wrap = (value: unknown): Doc => (isDoc(value) ? value : { '~value': value });
const unwrap = (doc: Doc): unknown => (Object.keys(doc).length === 1 && '~value' in doc ? doc['~value'] : doc);

/** Rows grouped by a key column, in query order. */
function grouped(db: Db, sql: string, key: string): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const row of db.all<Row>(sql)) {
    const k = String(row[key]);
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/** A namespace whose documents are each one row of one table, keyed by the document's key. */
function simple(namespace: string, table: string, specs: FieldSpec[], keyColumn = 'id', keyField = 'id'): Mapping {
  const all: FieldSpec[] = [derived(keyField), ...specs];
  return {
    namespaces: [namespace],
    write(w, _ns, key, doc) {
      const { columns, data } = split(asDoc(doc, `${namespace}/${key}`), all, { derived: { [keyField]: key } });
      w.insert(table, { ...columns, [keyColumn]: key, data });
    },
    read(db) {
      const out = new Map<string, unknown>();
      for (const row of db.all<Row>(`SELECT * FROM ${table}`)) out.set(String(row[keyColumn]), join(row, all, {}, { [keyField]: row[keyColumn] }));
      return out;
    },
  };
}

/** A namespace kept as whole documents in `records` (server-only; read by id or listed whole). */
function records(namespace: string): Mapping {
  return {
    namespaces: [namespace],
    write(w, _ns, key, doc) {
      w.insert('records', { kind: namespace, id: key, value: JSON.stringify(doc) });
    },
    read(db) {
      return new Map(db.all<{ id: string; value: string }>('SELECT id, value FROM records WHERE kind = ?', namespace).map((r) => [r.id, JSON.parse(r.value)]));
    },
  };
}

// ---- course singletons ------------------------------------------------------------------------------------------

const courseSettings: Mapping = {
  namespaces: ['course', 'teaching'],
  write(w, namespace, key, doc) {
    if (namespace === 'course' && key === 'schema') return; // replaced by PRAGMA user_version
    w.insert('course_settings', { key: namespace === 'course' ? key : `${namespace}/${key}`, value: JSON.stringify(doc) });
  },
  read(db, namespace) {
    const out = new Map<string, unknown>();
    for (const row of db.all<{ key: string; value: string }>("SELECT key, value FROM course_settings WHERE key NOT LIKE '~%'")) {
      const slash = row.key.indexOf('/');
      const [ns, key] = slash >= 0 ? [row.key.slice(0, slash), row.key.slice(slash + 1)] : ['course', row.key];
      if (ns === namespace) out.set(key, JSON.parse(row.value));
    }
    return out;
  },
};

// ---- the course plan --------------------------------------------------------------------------------------------

const CHAPTER: FieldSpec[] = [text('id'), text('title'), text('summary'), json('concept_ids', 'section_ids')];
// A section keeps on its live row what the route and the page list; links, notations and exercises go to tables of
// their own; every other field, Codex's free-form plan fields included, goes to section_plans with the key order.
const SECTION: FieldSpec[] = [text('id'), text('title'), text('core_question'), text('objective'), text('goal'), json('prerequisites'), text('review_status')];
const REF: FieldSpec[] = [text('source_id'), text('revision'), text('unit_id')];
const EXERCISE_REF: FieldSpec[] = [...REF, text('question'), text('part_of')];
const COVERAGE: FieldSpec[] = [...REF, text('disposition'), json('concept_ids', 'section_ids'), text('verification')];
const LISTS = { links: 'link', notations: 'notation' } as const;
const PLAN_LISTS = ['chapters', 'route', 'concepts', 'coverage'];

const curriculum: Mapping = {
  namespaces: ['curriculum'],
  write(w, _ns, key, value, all) {
    const doc = isDoc(value) && key === 'model' ? value : null;
    if (!doc || !PLAN_LISTS.every((field) => !(field in doc) || Array.isArray(doc[field]))) {
      w.insert('legacy_documents', { namespace: 'curriculum', key, value: JSON.stringify(value) });
      return;
    }
    const now = Date.now() / 1000;
    // A section keeps its updated_at when nothing of it changed (Records.put passes the stamps it had), so the live copy
    // sends only the sections a plan write changed.
    const stamps = all.get('~sections') as Map<string, { fingerprint: string; updated_at: number }> | undefined;
    const fingerprints = sectionFingerprints(doc);
    const chapters = (doc.chapters as unknown[] | undefined) ?? [];
    const route = (doc.route as unknown[] | undefined) ?? [];
    const concepts = (doc.concepts as unknown[] | undefined) ?? [];
    const chapterOf = new Map<string, string>();
    chapters.forEach((raw, position) => {
      const chapter = wrap(raw);
      const { columns, data } = split(chapter, CHAPTER);
      if (Array.isArray(chapter.concept_ids)) for (const id of chapter.concept_ids) if (!chapterOf.has(id)) chapterOf.set(id, String(chapter.id));
      w.insert('chapters', { ...columns, id: (columns.id as string) ?? `~${position}`, title: (columns.title as string) ?? '', position, data });
    });
    concepts.forEach((raw, position) => {
      const concept = wrap(raw);
      const id = typeof concept.id === 'string' ? concept.id : `~${position}`;
      const plan: Doc = { '~order': Object.keys(concept) };
      const kept: Doc = {};
      for (const [field, v] of Object.entries(concept)) {
        if (SECTION.some((s) => s.field === field)) kept[field] = v;
        else if (field in LISTS || field === 'exercises') continue;
        else plan[field] = v;
      }
      const { columns, data } = split(kept, SECTION);
      const routeIndex = route.indexOf(id);
      const stamp = stamps?.get(id);
      w.insert('sections', {
        ...columns,
        id,
        title: (columns.title as string) ?? '',
        position,
        chapter_id: chapterOf.get(id) ?? null,
        route_position: routeIndex >= 0 ? routeIndex : null,
        updated_at: stamp && stamp.fingerprint === fingerprints.get(id) ? stamp.updated_at : now,
        data,
      });
      w.insert('section_plans', { section_id: id, data: JSON.stringify(plan) });
      for (const [field, kind] of Object.entries(LISTS)) {
        const list = concept[field];
        if (!Array.isArray(list)) continue;
        list.forEach((ref, index) => {
          const { columns: c, data: d } = split(wrap(ref), REF);
          w.insert('section_refs', { section_id: id, kind, position: index, ...c, data: d });
        });
      }
      if (Array.isArray(concept.exercises)) {
        concept.exercises.forEach((exercise, index) => {
          const { columns: c, data: d } = split(wrap(exercise), EXERCISE_REF);
          w.insert('section_exercises', { section_id: id, position: index, ...c, data: d });
        });
      }
    });
    ((doc.coverage as unknown[] | undefined) ?? []).forEach((entry, position) => {
      const { columns, data } = split(wrap(entry), COVERAGE);
      w.insert('coverage', { position, ...columns, data });
    });
    // The plan document's key order, its route (which may name ids no section has) and any other fields it holds.
    // "~version" changes whenever the plan does, which Course.plan's cache notices.
    const head: Doc = { '~keys': Object.keys(doc), '~route': route, '~version': createHash('sha256').update(JSON.stringify(doc)).digest('hex').slice(0, 16) };
    for (const [field, v] of Object.entries(doc)) if (!PLAN_LISTS.includes(field)) head[field] = v;
    w.insert('course_settings', { key: '~curriculum', value: JSON.stringify(head) });
  },
  read(db) {
    const out = new Map<string, unknown>();
    const head = db.get<{ value: string }>("SELECT value FROM course_settings WHERE key = '~curriculum'");
    if (head) out.set('model', readPlan(db, JSON.parse(head.value)));
    for (const row of db.all<{ key: string; value: string }>("SELECT key, value FROM legacy_documents WHERE namespace = 'curriculum'")) out.set(row.key, JSON.parse(row.value));
    return out;
  },
};

/** What each section of a plan document is, as one string per section id: its own fields, where it stands (position,
 * chapter, route) and the coverage entries mapping it. A section whose string is unchanged by a write keeps updated_at. */
export function sectionFingerprints(doc: Doc): Map<string, string> {
  const chapters = Array.isArray(doc.chapters) ? doc.chapters : [];
  const route = Array.isArray(doc.route) ? doc.route : [];
  const coverage = Array.isArray(doc.coverage) ? doc.coverage : [];
  const chapterOf = new Map<string, unknown>();
  for (const chapter of chapters)
    if (isDoc(chapter) && Array.isArray(chapter.concept_ids)) for (const id of chapter.concept_ids) if (!chapterOf.has(id)) chapterOf.set(id, chapter.id);
  const out = new Map<string, string>();
  (Array.isArray(doc.concepts) ? doc.concepts : []).forEach((concept, position) => {
    const id = isDoc(concept) && typeof concept.id === 'string' ? concept.id : `~${position}`;
    const mapped = coverage.filter((e) => isDoc(e) && Array.isArray(e.concept_ids) && e.concept_ids.includes(id));
    out.set(id, JSON.stringify([concept, position, chapterOf.get(id) ?? null, route.indexOf(id), mapped]));
  });
  return out;
}

/** One section as the old plan stored it: what `curriculum.context` and prompts read. */
export function readSection(row: Row, plan: Doc, refs: Row[], exercises: Row[]): Doc {
  const order = plan['~order'] as string[];
  const values: Doc = { ...plan, ...join(row, SECTION) };
  for (const [field, kind] of Object.entries(LISTS)) values[field] = refs.filter((r) => r.kind === kind).map((r) => unwrap(join(r, REF)));
  values.exercises = exercises.map((r) => unwrap(join(r, EXERCISE_REF)));
  const doc: Doc = {};
  for (const field of order) if (field in values) doc[field] = values[field];
  return doc;
}

export function readPlan(db: Db, head: Doc): Doc {
  const chapters = db.all<Row>('SELECT * FROM chapters ORDER BY position').map((row) => unwrap(join(row, CHAPTER)));
  const refs = grouped(db, 'SELECT * FROM section_refs ORDER BY section_id, kind, position', 'section_id');
  const exercises = grouped(db, 'SELECT * FROM section_exercises ORDER BY section_id, position', 'section_id');
  const plans = new Map(db.all<{ section_id: string; data: string }>('SELECT section_id, data FROM section_plans').map((r) => [r.section_id, JSON.parse(r.data) as Doc]));
  const concepts = db
    .all<Row>('SELECT * FROM sections ORDER BY position')
    .map((row) => unwrap(readSection(row, plans.get(row.id as string)!, refs.get(row.id as string) ?? [], exercises.get(row.id as string) ?? [])));
  const coverage = db.all<Row>('SELECT * FROM coverage ORDER BY position').map((row) => unwrap(join(row, COVERAGE)));
  const lists: Doc = { chapters, route: head['~route'], concepts, coverage };
  const doc: Doc = {};
  for (const field of head['~keys'] as string[]) doc[field] = field in lists ? lists[field] : head[field];
  return doc;
}

// ---- sources ----------------------------------------------------------------------------------------------------

const SOURCE: FieldSpec[] = [text('path', undefined, ''), text('revision'), text('status', undefined, ''), json('converted_from')];
const REVISION: FieldSpec[] = [derived('source_id'), derived('revision'), text('path', undefined, ''), text('status', undefined, ''), external('units')];
const UNIT: FieldSpec[] = [text('id', 'unit_id'), text('text'), text('status')];

function splitKey(key: string): [string, string] {
  const index = key.indexOf(':');
  return index < 0 ? [key, ''] : [key.slice(0, index), key.slice(index + 1)];
}

const sourceRevisions: Mapping = {
  namespaces: ['source_revisions'],
  write(w, _ns, key, value, all) {
    const doc = asDoc(value, `source_revisions/${key}`);
    const [sourceId, revision] = splitKey(key);
    const units = Array.isArray(doc.units) ? doc.units : null;
    const { columns, data } = split(doc, REVISION, { derived: { source_id: sourceId, revision }, inline: units ? [] : ['units'] });
    // What readings.annotate computes on every read today: the pages of a PDF revision, read and with problems.
    const pages = (units ?? []).filter((u) => isDoc(u) && isDoc(u.locator) && 'page' in u.locator).length;
    let read = 0;
    let problems = 0;
    for (const [readingKey, reading] of all.get('page_readings') ?? []) {
      if (!readingKey.startsWith(`${sourceId}:${revision}:`)) continue;
      read++;
      if (isDoc(reading) && Array.isArray(reading.problems) && reading.problems.length) problems++;
    }
    w.insert('source_revisions', { ...columns, source_id: sourceId, revision, pages, pages_read: read, problem_pages: problems, data });
    (units ?? []).forEach((raw, position) => {
      const unit = wrap(raw);
      const { columns: c, data: d } = split(unit, UNIT);
      const locator = isDoc(unit.locator) ? unit.locator : {};
      // A unit without a string id (none seen) gets a placeholder key; rebuilding knows it by the "~" prefix.
      const unitId = typeof c.unit_id === 'string' && !c.unit_id.startsWith('~') ? c.unit_id : `~${position}`;
      w.insert('source_units', { source_id: sourceId, revision, position, page: typeof locator.page === 'number' ? locator.page : null, ...c, unit_id: unitId, data: d });
    });
  },
  read(db) {
    const units = grouped(db, "SELECT *, source_id || ':' || revision AS k FROM source_units ORDER BY source_id, revision, position", 'k');
    // readRevision below rebuilds one revision the same way.
    const out = new Map<string, unknown>();
    for (const row of db.all<Row>('SELECT * FROM source_revisions')) {
      const k = `${row.source_id}:${row.revision}`;
      const list = (units.get(k) ?? []).map((u) => unwrap(join(String(u.unit_id).startsWith('~') ? { ...u, unit_id: null } : u, UNIT)));
      out.set(k, join(row, REVISION, { units: list }, { source_id: row.source_id, revision: row.revision }));
    }
    return out;
  },
};

/** One source revision as the old format stored it (its snapshot with units), or null. */
export function readRevision(db: Db, sourceId: string, revision: string): Doc | null {
  const row = db.get<Row>('SELECT * FROM source_revisions WHERE source_id = ? AND revision = ?', sourceId, revision);
  if (!row) return null;
  const units = db
    .all<Row>('SELECT * FROM source_units WHERE source_id = ? AND revision = ? ORDER BY position', sourceId, revision)
    .map((u) => unwrap(join(String(u.unit_id).startsWith('~') ? { ...u, unit_id: null } : u, UNIT)));
  return join(row, REVISION, { units }, { source_id: sourceId, revision });
}

/** A sources row as the old format stored the source. */
export function readSource(row: Row): Doc {
  return join(row, [derived('id'), ...SOURCE], {}, { id: row.id });
}

/** A figures row as the old format stored the figure. */
export function readFigure(row: Row): Doc {
  return join(row, FIGURE, {}, { id: row.id });
}

const FIGURE: FieldSpec[] = [
  text('label'),
  text('caption'),
  text('description'),
  json('box'),
  derived('id'),
  text('source_id', undefined, ''),
  text('revision', undefined, ''),
  int('page', undefined, 0),
  int('index', 'position'),
];
const figures = simple('figures', 'figures', FIGURE.filter((s) => s.field !== 'id'));
// simple() puts the id first in the key order; figures store it after description, so give the real order explicitly.
figures.write = (w, _ns, key, doc) => {
  const { columns, data } = split(asDoc(doc, `figures/${key}`), FIGURE, { derived: { id: key } });
  w.insert('figures', { ...columns, id: key, data });
};
figures.read = (db) => new Map(db.all<Row>('SELECT * FROM figures').map((row) => [row.id as string, join(row, FIGURE, {}, { id: row.id })]));

// page_readings.figures[] repeats the figures rows; it is stored as ids when every entry equals its row as the reading
// shows it, and kept whole in `data` otherwise.
const READING: FieldSpec[] = [derived('source_id'), derived('revision'), derived('page'), text('text', undefined, ''), external('figures'), json('problems'), real('read_at')];
const figureView = (f: Doc) => ({ label: f.label, caption: f.caption, description: f.description, box: f.box, id: f.id });

const pageReadings: Mapping = {
  namespaces: ['page_readings'],
  write(w, _ns, key, value, all) {
    const doc = asDoc(value, `page_readings/${key}`);
    const parts = key.split(':');
    const page = Number(parts.at(-1));
    const sourceId = parts[0];
    const revision = parts.slice(1, -1).join(':');
    const known = all.get('figures') ?? new Map<string, unknown>();
    const listed = Array.isArray(doc.figures) ? doc.figures : null;
    const byId = listed !== null && listed.every((f) => isDoc(f) && typeof f.id === 'string' && isDoc(known.get(f.id)) && same(figureView(known.get(f.id) as Doc), f));
    const { columns, data } = split(doc, READING, { derived: { source_id: sourceId, revision, page }, inline: byId ? [] : ['figures'] });
    w.insert('page_readings', { ...columns, source_id: sourceId, revision, page, doc_key: key, figure_ids: byId ? JSON.stringify(listed!.map((f) => (f as Doc).id)) : null, data });
  },
  read(db) {
    const rows = new Map(db.all<Row>('SELECT * FROM figures').map((row) => [row.id as string, join(row, FIGURE, {}, { id: row.id })]));
    const out = new Map<string, unknown>();
    for (const row of db.all<Row>('SELECT * FROM page_readings')) out.set(row.doc_key as string, readReading(db, row, rows));
    return out;
  },
};

/** One page reading as the old format stored it. `figures` holds the figure rows rebuilt, or is read as needed. */
export function readReading(db: Db, row: Row, figures?: Map<string, Doc>): Doc {
  const ids = parse(row.figure_ids) as string[] | undefined;
  const figure = (id: string) => figures?.get(id) ?? join(db.get<Row>('SELECT * FROM figures WHERE id = ?', id)!, FIGURE, {}, { id });
  const listed = ids?.map((id) => figureView(figure(id)));
  return join(row, READING, { figures: listed }, { source_id: row.source_id, revision: row.revision, page: Number(row.page) });
}

// ---- turns ------------------------------------------------------------------------------------------------------

export const TURN: FieldSpec[] = [
  bool('record_user'),
  derived('id'),
  text('concept_id', 'section_id', ''),
  external('prompt'),
  text('channel', undefined, ''),
  text('chapter_id'),
  text('language'),
  external('source_refs'),
  int('attempt', undefined, 1),
  text('status', undefined, ''),
  external('text'),
  external('final_text'),
  int('sequence', undefined, 0),
  real('started_at', undefined, 0),
  external('attempts'),
  text('title'),
  real('revealed_at'),
  text('error'),
];
const ATTEMPT: FieldSpec[] = [int('attempt'), text('text'), text('status'), text('error')];

/** A turn's text fields, as turn_texts stores them: text, prompt and source refs, each only when it has the expected type;
 * final_text is not stored when it equals text (every completed turn). */
function turnInline(doc: Doc): string[] {
  const inline: string[] = [];
  if ('text' in doc && typeof doc.text !== 'string') inline.push('text');
  if ('prompt' in doc && typeof doc.prompt !== 'string') inline.push('prompt');
  if ('final_text' in doc && doc.final_text !== doc.text) inline.push('final_text');
  if ('source_refs' in doc && !Array.isArray(doc.source_refs)) inline.push('source_refs');
  if ('attempts' in doc && !Array.isArray(doc.attempts)) inline.push('attempts');
  return inline;
}

const streams: Mapping = {
  namespaces: ['streams'],
  write(w, _ns, key, value) {
    const doc = asDoc(value, `streams/${key}`);
    const inline = turnInline(doc);
    const { columns, data } = split(doc, TURN, { derived: { id: key }, inline });
    const turnText = typeof doc.text === 'string' ? doc.text : '';
    w.insert('turns', { ...columns, id: key, text_bytes: Buffer.byteLength(turnText), data });
    w.insert('turn_texts', {
      turn_id: key,
      text: turnText,
      source_refs: inline.includes('source_refs') ? null : encodeJson(doc, 'source_refs'),
      prompt: inline.includes('prompt') ? null : ((doc.prompt as string | undefined) ?? null),
    });
    if (Array.isArray(doc.attempts)) {
      doc.attempts.forEach((attempt, position) => {
        const { columns: c, data: d } = split(wrap(attempt), ATTEMPT);
        w.insert('turn_attempts', { turn_id: key, position, ...c, data: d });
      });
    }
  },
  read(db) {
    const texts = new Map(db.all<Row>('SELECT * FROM turn_texts').map((r) => [r.turn_id as string, r]));
    const attempts = grouped(db, 'SELECT * FROM turn_attempts ORDER BY turn_id, position', 'turn_id');
    const out = new Map<string, unknown>();
    for (const row of db.all<Row>('SELECT * FROM turns')) out.set(row.id as string, readTurn(row, texts.get(row.id as string), attempts.get(row.id as string) ?? []));
    return out;
  },
};

/** A turn as the old format stored it (without its snapshots), from its rows. */
export function readTurn(row: Row, texts: Row | undefined, attempts: Row[]): Doc {
  const turnText = texts ? (texts.text as string) : '';
  return join(
    row,
    TURN,
    {
      prompt: texts?.prompt ?? undefined,
      source_refs: parse(texts?.source_refs),
      text: turnText,
      final_text: turnText,
      attempts: attempts.map((a) => unwrap(join(a, ATTEMPT))),
    },
    { id: row.id },
  );
}

export function deflateText(value: string): Uint8Array {
  return deflateSync(Buffer.from(value), { level: 6 });
}
export function inflateText(blob: Uint8Array): string {
  return inflateSync(blob).toString('utf8');
}

const streamSnapshots: Mapping = {
  namespaces: ['stream_snapshots'],
  raw: true,
  write(w, _ns, key, doc) {
    // The stored document text deflated, byte for byte. Slot -1 holds a converted document; the new app writes one slot
    // per attempt.
    w.insert('turn_snapshots', { turn_id: key, slot: -1, snapshot: deflateText(doc as string) });
  },
  read(db) {
    return new Map(db.all<{ turn_id: string; snapshot: Uint8Array }>('SELECT turn_id, snapshot FROM turn_snapshots WHERE slot = -1').map((r) => [r.turn_id, inflateText(r.snapshot)]));
  },
};

// ---- lessons ----------------------------------------------------------------------------------------------------

export const LESSON: FieldSpec[] = [
  derived('id'),
  text('concept_id', 'section_id', ''),
  text('request'),
  real('created_at', undefined, 0),
  external('steps'),
  json('outline'),
  text('prepared'),
  text('replaced_by'),
  real('replaced_at'),
];
export const STEP: FieldSpec[] = [text('title', undefined, ''), bool('added'), text('turn_id'), text('request_id'), external('check'), bool('replied'), json('answer')];

const lessons: Mapping = {
  namespaces: ['lessons'],
  write(w, _ns, key, value) {
    const doc = asDoc(value, `lessons/${key}`);
    const steps = Array.isArray(doc.steps) ? doc.steps : null;
    const { columns, data } = split(doc, LESSON, { derived: { id: key }, inline: steps ? [] : ['steps'] });
    w.insert('lessons', { ...columns, id: key, data });
    (steps ?? []).forEach((raw, position) => {
      const step = wrap(raw);
      const { columns: c, data: d } = split(step, STEP);
      const answer = isDoc(step.answer) ? step.answer : null;
      w.insert('lesson_steps', {
        lesson_id: key,
        position,
        ...c,
        has_check: 'check' in step ? 1 : 0,
        answered_at: answer && typeof answer.answered_at === 'number' ? answer.answered_at : null,
        data: d,
      });
      if ('check' in step) w.insert('lesson_step_checks', { lesson_id: key, position, check_q: JSON.stringify(step.check) });
    });
  },
  read(db) {
    const checks = new Map(db.all<{ lesson_id: string; position: number; check_q: string }>('SELECT * FROM lesson_step_checks').map((r) => [`${r.lesson_id}\n${r.position}`, JSON.parse(r.check_q)]));
    const steps = grouped(db, 'SELECT * FROM lesson_steps ORDER BY lesson_id, position', 'lesson_id');
    const out = new Map<string, unknown>();
    for (const row of db.all<Row>('SELECT * FROM lessons')) out.set(row.id as string, readLesson(row, steps.get(row.id as string) ?? [], checks));
    return out;
  },
};

export function readLesson(row: Row, steps: Row[], checks: Map<string, unknown>): Doc {
  const list = steps.map((s) => unwrap(join(s, STEP, { check: checks.get(`${s.lesson_id}\n${s.position}`) })));
  return join(row, LESSON, { steps: list }, { id: row.id });
}

// ---- interactions -----------------------------------------------------------------------------------------------

export const INTERACTION: FieldSpec[] = [derived('id'), text('role', undefined, ''), text('text', undefined, ''), text('concept_id', 'section_id'), text('kind'), int('sequence', undefined, 0)];

export function turnOfInteraction(id: string): string | null {
  for (const prefix of ['stream-user:', 'stream:', 'check-answer:']) if (id.startsWith(prefix)) return id.slice(prefix.length);
  return null;
}

const interactions: Mapping = {
  namespaces: ['interactions'],
  write(w, _ns, key, doc) {
    const { columns, data } = split(asDoc(doc, `interactions/${key}`), INTERACTION, { derived: { id: key } });
    w.insert('interactions', { ...columns, id: key, turn_id: turnOfInteraction(key), data });
  },
  read(db) {
    return new Map(db.all<Row>('SELECT * FROM interactions').map((row) => [row.id as string, join(row, INTERACTION, {}, { id: row.id })]));
  },
};

// ---- exercises --------------------------------------------------------------------------------------------------

const EXERCISE: FieldSpec[] = [
  derived('id'),
  text('concept_id', 'section_id', ''),
  external('question'),
  text('origin'),
  external('source_refs'),
  text('status'),
  external('history'),
  real('created_at'),
  external('parts'),
  text('kind'),
  text('set_id'),
  text('session_id'),
  text('chapter_id'),
  external('options'),
  external('correct'),
  external('answer'),
];
const HISTORY: FieldSpec[] = [text('action'), text('outcome'), text('kind'), text('evidence_id')];
const BODY = ['question', 'parts', 'options', 'correct', 'answer', 'source_refs'] as const;

const practiceTasks: Mapping = {
  namespaces: ['practice_tasks'],
  write(w, _ns, key, value) {
    const doc = asDoc(value, `practice_tasks/${key}`);
    const history = Array.isArray(doc.history) ? doc.history : null;
    const inline = history ? [] : ['history'];
    const { columns, data } = split(doc, EXERCISE, { derived: { id: key }, inline });
    // The page lists exercises by these derived columns (core/course/exercises.ts, compared with Python's rules in
    // tests/practice.test.ts); they are never read back into the record.
    w.insert('exercises', {
      ...columns,
      id: key,
      ...exerciseColumns(doc),
      history_count: (history ?? []).length,
      updated_at: (columns.created_at as number | null) ?? 0,
      data,
    });
    const body: Record<string, Value> = { exercise_id: key, correct: null, data: null };
    for (const field of BODY) body[field] = field === 'correct' ? null : encodeJson(doc, field);
    // correct is any JSON in old records; kept as JSON in the body's data.
    if ('correct' in doc) body.data = JSON.stringify({ correct: doc.correct });
    w.insert('exercise_bodies', body);
    (history ?? []).forEach((entry, position) => {
      const { columns: c, data: d } = split(wrap(entry), HISTORY);
      w.insert('exercise_attempts', { exercise_id: key, position, ...c, data: d });
    });
  },
  read(db) {
    const bodies = new Map(db.all<Row>('SELECT * FROM exercise_bodies').map((r) => [r.exercise_id as string, r]));
    const history = grouped(db, 'SELECT * FROM exercise_attempts ORDER BY exercise_id, position', 'exercise_id');
    const out = new Map<string, unknown>();
    for (const row of db.all<Row>('SELECT * FROM exercises')) {
      const id = row.id as string;
      const body = bodies.get(id);
      const extra = (parse(body?.data) as Doc | undefined) ?? {};
      out.set(
        id,
        join(
          row,
          EXERCISE,
          {
            question: parse(body?.question),
            parts: parse(body?.parts),
            options: parse(body?.options),
            answer: parse(body?.answer),
            source_refs: parse(body?.source_refs),
            correct: extra.correct,
            history: (history.get(id) ?? []).map((h) => unwrap(join(h, HISTORY))),
          },
          { id },
        ),
      );
    }
    return out;
  },
};

// ---- side questions ---------------------------------------------------------------------------------------------

const BRANCH: FieldSpec[] = [
  derived('id'),
  text('question'),
  text('selection'),
  text('main_turn_id'),
  text('selected_turn_id'),
  text('selected_task_id'),
  external('selected_lecture'),
  external('selected_exercise'),
  text('turn_id'),
  text('status'),
  real('created_at'),
  external('replies'),
  // What the Questions panel shows of a thread without its bodies (lane A).
  json('anchor'),
  json('restore_point'),
  json('decision'),
  text('choice'),
  text('supplement_turn_id'),
  bool('returned'),
  bool('from_sender'),
  json('images'),
];
const REPLY: FieldSpec[] = [text('id'), text('question'), text('selection'), text('turn_id'), real('created_at'), json('images')];

const webBranches: Mapping = {
  namespaces: ['web_branches'],
  write(w, _ns, key, value) {
    const doc = asDoc(value, `web_branches/${key}`);
    const replies = Array.isArray(doc.replies) ? doc.replies : null;
    const { columns, data } = split(doc, BRANCH, { derived: { id: key }, inline: 'replies' in doc && !replies ? ['replies'] : [] });
    const anchor = isDoc(doc.anchor) ? doc.anchor : {};
    const restore = isDoc(doc.restore_point) ? doc.restore_point : {};
    const section = typeof anchor.concept_id === 'string' ? anchor.concept_id : typeof restore.concept_id === 'string' ? restore.concept_id : null;
    w.insert('side_questions', { ...columns, id: key, section_id: section, data });
    if ('selected_lecture' in doc || 'selected_exercise' in doc) {
      w.insert('side_question_excerpts', { question_id: key, lecture: encodeJson(doc, 'selected_lecture'), exercise: encodeJson(doc, 'selected_exercise') });
    }
    (replies ?? []).forEach((reply, position) => {
      const { columns: c, data: d } = split(wrap(reply), REPLY);
      w.insert('side_question_replies', { question_id: key, position, ...c, data: d });
    });
  },
  read(db) {
    const excerpts = new Map(db.all<Row>('SELECT * FROM side_question_excerpts').map((r) => [r.question_id as string, r]));
    const replies = grouped(db, 'SELECT * FROM side_question_replies ORDER BY question_id, position', 'question_id');
    const out = new Map<string, unknown>();
    for (const row of db.all<Row>('SELECT * FROM side_questions')) {
      const id = row.id as string;
      const e = excerpts.get(id);
      out.set(
        id,
        join(
          row,
          BRANCH,
          {
            selected_lecture: parse(e?.lecture),
            selected_exercise: parse(e?.exercise),
            replies: (replies.get(id) ?? []).map((r) => unwrap(join(r, REPLY))),
          },
          { id },
        ),
      );
    }
    return out;
  },
};

// ---- the rest -----------------------------------------------------------------------------------------------------

const KEY_POINTS: FieldSpec[] = [derived('concept_id'), external('points'), text('origin'), text('turn_id'), real('written_at'), json('requests')];
const keyPoints: Mapping = {
  namespaces: ['key_points'],
  write(w, _ns, key, value) {
    const doc = asDoc(value, `key_points/${key}`);
    const { columns, data } = split(doc, KEY_POINTS, { derived: { concept_id: key } });
    w.insert('key_points', { ...columns, section_id: key, point_count: Array.isArray(doc.points) ? doc.points.length : 0, data });
    if ('points' in doc) w.insert('key_point_bodies', { section_id: key, points: JSON.stringify(doc.points) });
  },
  read(db) {
    const bodies = new Map(db.all<{ section_id: string; points: string }>('SELECT * FROM key_point_bodies').map((r) => [r.section_id, JSON.parse(r.points)]));
    return new Map(db.all<Row>('SELECT * FROM key_points').map((row) => [row.section_id as string, join(row, KEY_POINTS, { points: bodies.get(row.section_id as string) }, { concept_id: row.section_id })]));
  },
};

const DRILL: FieldSpec[] = [derived('id'), text('kind'), text('way'), text('concept_id', 'section_id'), text('chapter_id'), external('turn_ids'), real('created_at'), real('updated_at')];
const drillSessions: Mapping = {
  namespaces: ['drill_sessions'],
  write(w, _ns, key, value) {
    const doc = asDoc(value, `drill_sessions/${key}`);
    const turns = Array.isArray(doc.turn_ids) && doc.turn_ids.every((t) => typeof t === 'string') ? (doc.turn_ids as string[]) : null;
    const { columns, data } = split(doc, DRILL, { derived: { id: key }, inline: 'turn_ids' in doc && !turns ? ['turn_ids'] : [] });
    w.insert('drill_sessions', { ...columns, id: key, data });
    (turns ?? []).forEach((turn, position) => w.insert('drill_turns', { session_id: key, position, turn_id: turn }));
  },
  read(db) {
    const turns = grouped(db, 'SELECT * FROM drill_turns ORDER BY session_id, position', 'session_id');
    return new Map(
      db.all<Row>('SELECT * FROM drill_sessions').map((row) => [row.id as string, join(row, DRILL, { turn_ids: (turns.get(row.id as string) ?? []).map((t) => t.turn_id) }, { id: row.id })]),
    );
  },
};

const SHEET: FieldSpec[] = [derived('id'), text('title'), external('markdown'), json('scope'), real('created_at'), real('updated_at')];
const sheets: Mapping = {
  namespaces: ['sheets'],
  write(w, _ns, key, value) {
    const doc = asDoc(value, `sheets/${key}`);
    const inline = 'markdown' in doc && typeof doc.markdown !== 'string' ? ['markdown'] : [];
    const { columns, data } = split(doc, SHEET, { derived: { id: key }, inline });
    w.insert('sheets', { ...columns, id: key, data });
    if ('markdown' in doc && !inline.length) w.insert('sheet_bodies', { sheet_id: key, markdown: doc.markdown as string });
  },
  read(db) {
    const bodies = new Map(db.all<{ sheet_id: string; markdown: string }>('SELECT * FROM sheet_bodies').map((r) => [r.sheet_id, r.markdown]));
    return new Map(db.all<Row>('SELECT * FROM sheets').map((row) => [row.id as string, join(row, SHEET, { markdown: bodies.get(row.id as string) }, { id: row.id })]));
  },
};

const preparationPayloads: Mapping = {
  namespaces: ['preparation_payloads'],
  raw: true,
  write(w, _ns, key, doc) {
    w.insert('preparation_payloads', { job_id: key, payload: deflateText(doc as string) });
  },
  read(db) {
    return new Map(db.all<{ job_id: string; payload: Uint8Array }>('SELECT * FROM preparation_payloads').map((r) => [r.job_id, inflateText(r.payload)]));
  },
};

export const MAPPINGS: Mapping[] = [
  courseSettings,
  curriculum,
  simple('sources', 'sources', SOURCE),
  sourceRevisions,
  figures,
  pageReadings,
  streams,
  streamSnapshots,
  lessons,
  interactions,
  practiceTasks,
  simple('practice_jobs', 'practice_jobs', [
    text('concept_id', 'section_id'),
    text('action'),
    text('task_id', 'exercise_id'),
    text('purpose'),
    text('set_id'),
    bool('processed'),
    text('error'),
    real('withdrawn_at'),
    // What the practice view shows of a request while it runs or after it was stopped (lane A).
    text('answer'),
    text('question'),
    json('images'),
    text('variant_of'),
    text('note'),
    json('replaces'),
  ]),
  simple('evidence', 'evidence', [
    text('kind'),
    text('concept_id', 'section_id'),
    text('exercise_id'),
    text('session_id'),
    text('outcome'),
    text('level'),
    text('retest_of'),
    text('interaction_id'),
    real('assessed_at'),
  ]),
  webBranches,
  simple('annotations', 'annotations', [
    text('kind'),
    text('concept_id', 'section_id'),
    text('turn_id'),
    text('task_id'),
    text('sheet_id'),
    text('passage'),
    int('occurrence'),
    text('note'),
    json('source'),
    real('created_at'),
    real('updated_at'),
  ]),
  simple('memory', 'memory_entries', [
    text('kind', undefined, ''),
    text('text', undefined, ''),
    text('status', undefined, ''),
    text('concept_id', 'section_id'),
    text('merged_into'),
    text('consolidated_by'),
    real('created_at', undefined, 0),
    real('updated_at'),
  ]),
  simple('memory_requests', 'memory_requests', [text('text'), text('concept_id', 'section_id'), text('turn_id'), real('created_at')]),
  keyPoints,
  simple('chapter_sheets', 'chapter_sheets', [text('connection'), json('basis'), text('turn_id'), real('written_at')], 'chapter_id', 'chapter_id'),
  simple('review_sets', 'review_sets', [text('kind'), text('concept_id', 'section_id'), text('chapter_id'), bool('prepared'), real('closed_at'), real('created_at')]),
  simple('review_warm_ups', 'review_warm_ups', [real('dismissed_at')], 'section_id', 'concept_id'),
  drillSessions,
  sheets,
  simple('studio_handoffs', 'handoffs', [text('label'), text('request'), text('thread_id'), real('created_at'), json('place'), json('result')]),
  simple('course_change', 'course_changes', [text('concept_id', 'section_id'), text('request'), text('status'), real('created_at'), real('updated_at')]),
  simple(
    'chapter_builds',
    'chapter_builds',
    [text('status'), text('trigger'), text('turn_id'), int('attempt'), real('requested_at'), real('started_at'), real('finished_at'), bool('discarded'), text('error')],
    'chapter_id',
    'chapter_id',
  ),
  simple('preparation_jobs', 'preparation_jobs', [
    text('concept_id', 'section_id'),
    text('status'),
    text('reason'),
    text('fingerprint'),
    text('language'),
    text('used_by'),
    real('used_at'),
    real('created_at'),
  ]),
  preparationPayloads,
  simple('deferred_explanations', 'deferred_explanations', [
    text('interaction_id'),
    text('target_concept_id', 'target_section_id'),
    text('provisional_answer_interaction_id'),
    text('status'),
    text('answer_interaction_id'),
  ]),
  ...[
    'sidequestions',
    'background_jobs',
    'background_receipts',
    'derived_notes',
    'checkpoint_receipts',
    'memory_notes',
    'memory_consolidations',
    'evidence_deferred',
    'evidence_resolutions',
    'concept_graph',
  ].map(records),
];
