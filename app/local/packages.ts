// Course packages (throughline/packages.py, ADR 0020): one `.throughline` file holding a copy of a course and its
// sources, to give to someone else or to move or back up one's own. Importing one makes a new course in the library;
// nothing syncs back.
//
// The package format is today's, unchanged (docs/stability.md): a zip whose course.sqlite3 is the old single-table
// `documents` format at schema 7. An export rebuilds every old document from the new tables (the converter's
// mappings) into such a file; an import writes the shared documents into an old-format file and converts it.

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { Db } from '../core/platform/db';
import { ZipError, ZipReader, ZipWriter, type ZipEntry } from '../core/platform/zip';
import { OperationError } from '../core/course/records';
import { convert, ConversionError, CURRENT_OLD_FORMAT } from '../core/convert/convert';
import { MAPPINGS } from '../core/convert/mappings';
import { pyDumps, type Doc } from '../core/db/record';
import { execute } from '../core/ops/registry';
import '../core/ops/modules';
import { STEP_CONTINUE_REQUEST, STEP_LESSON_REQUEST } from '../core/teach/wording';
import { PREPARED_STEP } from '../core/course/operations';
import { freeName } from './library/library';
import { NAME, coursePath, ownDir } from './library/paths';
import { VERSION } from './version';

export const FORMAT = 1;
export const SUFFIX = '.throughline';
export const LEVELS = ['route', 'lessons', 'everything'] as const;
export type Level = (typeof LEVELS)[number];
// How a recipient takes a package: as the course it was, or as a fresh start at most at the lessons level, optionally
// with the sender's annotations and side questions to read.
export const MODES = ['continue', 'fresh', 'fresh-with-notes'] as const;
export type Mode = (typeof MODES)[number];

// The lowest share level whose packages carry each namespace. A namespace missing here, such as one an older Throughline
// wrote, is carried only by Everything.
export const NAMESPACES: Record<string, Level> = {
  // The course as built: the route and the sources as they were read.
  curriculum: 'route', sources: 'route', source_revisions: 'route', page_readings: 'route', figures: 'route',
  // What the sender's teacher wrote. Route and lessons carries the lessons and exercises among them (`share`).
  lessons: 'lessons', streams: 'lessons', practice_tasks: 'lessons',
  // Key points come with the lessons they sum up (`share`); the changes the sender asked for stay theirs.
  key_points: 'lessons', chapter_sheets: 'lessons',
  // The concept graph is part of the course plan.
  concept_graph: 'route',
  // Frozen prompts hold the sender's course memory, profile and session, so they never leave a course below Everything.
  stream_snapshots: 'everything',
  // The sender's own learning, and the work queued for it.
  interactions: 'everything', evidence: 'everything', evidence_deferred: 'everything', evidence_resolutions: 'everything',
  sidequestions: 'everything', web_branches: 'everything', teaching: 'everything', deferred_explanations: 'everything',
  checkpoint_receipts: 'everything', memory: 'everything', memory_notes: 'everything', memory_requests: 'everything',
  memory_consolidations: 'everything', derived_notes: 'everything', annotations: 'everything', review_sets: 'everything', drill_sessions: 'everything', studio_handoffs: 'everything', sheets: 'everything',
  review_postponements: 'everything', review_warm_ups: 'everything', course_change: 'everything',
  practice_jobs: 'everything', preparation_jobs: 'everything', preparation_payloads: 'everything',
  chapter_builds: 'everything', background_jobs: 'everything', background_receipts: 'everything',
};
// The course namespace holds both kinds, so its keys are classified one by one.
export const COURSE_KEYS: Record<string, Level> = {
  metadata: 'route', schema: 'route', preferences: 'route', widgets: 'route', cover: 'route', built_for: 'route', imported: 'route',
  position: 'everything', profile: 'everything',
};

// What a shared lesson step, turn and exercise keep: what the teacher wrote, never the sender's answers or prompts.
const STEP_KEYS = ['title', 'added', 'check', 'replied'];
const TURN_KEYS = ['id', 'concept_id', 'channel', 'prompt', 'language', 'source_refs', 'attempt', 'status', 'text', 'final_text', 'sequence',
  'started_at', 'completed_at', 'title'];
const TASK_KEYS = ['id', 'concept_id', 'question', 'origin', 'source_refs', 'parts', 'exercise', 'variant_of', 'created_at'];
// What the sender's learner profile says about the course; their prior knowledge and notes stay theirs.
const BUILT_FOR = ['goal', 'depth', 'focus'];

/** Attached images (throughline/images.py: FOLDER, NAME). */
export const IMAGES = 'answer_images';
const IMAGE_NAME = '[0-9a-f]{64}\\.(png|jpg|gif|webp)';
const SEGMENT = '[A-Za-z0-9][A-Za-z0-9._-]{0,127}';
// The only entries a package may hold. Anything else, a path out of the course folder included, refuses the package.
export const ENTRY = new RegExp(`^(?:manifest\\.json|course\\.sqlite3|sources/${SEGMENT}/[0-9a-f]{64}|${IMAGES}/${IMAGE_NAME})$`);
// Against a package that unpacks to far more than it holds (a zip bomb): what its entries declare, which unpacking never
// exceeds, is capped, and beyond RATIO_FLOOR may be at most MAX_RATIO times the package's size.
const MAX_UNPACKED = 8 * 2 ** 30;
const MAX_RATIO = 50;
const RATIO_FLOOR = 2 ** 30;
const MAX_MANIFEST = 2 ** 20;

export type Row = [namespace: string, key: string, value: string];
type Records = Map<string, Doc>;

const isDoc = (value: unknown): value is Doc => typeof value === 'object' && value !== null && !Array.isArray(value);
/** Python's truthiness, for the values JSON holds. */
const truthy = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : isDoc(value) ? Object.keys(value).length > 0 : !!value;
const pick = (doc: Doc, keys: string[]): Doc => Object.fromEntries(keys.filter((k) => k in doc).map((k) => [k, doc[k]]));
const get = <T>(map: Map<string, T>, key: unknown): T | undefined => (typeof key === 'string' ? map.get(key) : undefined);

// Python's `\s` on str: Unicode whitespace including the separators \x1c-\x1f and U+0085, but not U+FEFF.
const PY_SPACE = '(?:(?!\\ufeff)[\\s\\x1c-\\x1f\\x85])';
// throughline/memory.py strip(): `$` without MULTILINE also matches before a final newline.
const TEACHER_BLOCKS = new RegExp(`${PY_SPACE}*<(course-memory|course-change|key-points)>[\\s\\S]*?(?:<\\/\\1>|(?=\\n?$))`, 'g');

/** Text as the learner sees it: without the teacher's memory note, suggested course change or key points. */
export function stripMemory(text: string): string {
  return (text || '').replace(TEACHER_BLOCKS, '');
}

/** The file name of a Unix or Windows path: `path.basename` on Linux does not split on backslashes. */
function fileName(raw: string): string {
  const trimmed = raw.replace(/[/\\]+$/, '');
  const slash = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
}

/** Keeps only the file name in a source or source-revision record's `path` and `converted_from.path`, so a package
 * never carries folders from the sender's computer (ADR 0020). */
function stripSourcePaths(doc: unknown): unknown {
  if (!isDoc(doc)) return doc;
  const out: Doc = { ...doc };
  if (typeof out.path === 'string') out.path = fileName(out.path);
  if (isDoc(out.converted_from) && typeof out.converted_from.path === 'string') {
    out.converted_from = { ...out.converted_from, path: fileName(out.converted_from.path) };
  }
  return out;
}

/** The records a course carries at a share level, from its (namespace, key, value) rows, values as JSON text. With
 * `notes`, the sender's learner annotations and answered side questions come too, marked as theirs (`from_sender`). */
export function share(rows: Iterable<Row>, level: Level, notes = false): Row[] {
  if (level === 'everything') {
    return [...rows].map(([namespace, key, value]) =>
      namespace === 'sources' || namespace === 'source_revisions'
        ? [namespace, key, pyDumps(stripSourcePaths(JSON.parse(value)))]
        : [namespace, key, value],
    );
  }
  const rank = LEVELS.indexOf(level);
  const kept = new Map<string, Records>();
  let profile: unknown = null;
  for (const [namespace, key, value] of rows) {
    if (namespace === 'course' && key === 'profile') profile = JSON.parse(value);
    const own = namespace === 'course' ? (Object.hasOwn(COURSE_KEYS, key) ? COURSE_KEYS[key] : 'everything') : Object.hasOwn(NAMESPACES, namespace) ? NAMESPACES[namespace] : 'everything';
    if (LEVELS.indexOf(own) <= rank || (notes && (namespace === 'annotations' || namespace === 'web_branches'))) {
      if (!kept.has(namespace)) kept.set(namespace, new Map());
      const parsed = JSON.parse(value);
      kept.get(namespace)!.set(key, (namespace === 'sources' || namespace === 'source_revisions' ? stripSourcePaths(parsed) : parsed) as Doc);
    }
  }
  const pop = (namespace: string): Records => {
    const found = kept.get(namespace) ?? new Map();
    kept.delete(namespace);
    return found;
  };
  const streams = pop('streams');
  const lessons = pop('lessons');
  const tasks = pop('practice_tasks');
  const shared = new Map<string, Records>([
    ['streams', new Map()],
    ['lessons', new Map()],
    ['practice_tasks', new Map()],
  ]);
  const sharedStreams = shared.get('streams')!;
  const sharedTasks = shared.get('practice_tasks')!;
  if (level === 'lessons') {
    for (const lesson of lessons.values()) {
      if (truthy(lesson.replaced_by)) continue; // a lesson a New lesson replaced is the sender's history (ADR 0023)
      const [steps, written] = sharedSteps(lesson, streams);
      if (written.length) {
        // What the sender asked for is theirs: the lesson and its steps carry the request a plain Start or Continue
        // makes, which is what the recipient's reveal records.
        shared.get('lessons')!.set(lesson.id as string, { ...pick(lesson, ['id', 'concept_id', 'created_at', 'outline']), request: STEP_LESSON_REQUEST, steps });
        written.forEach((turn, number) => {
          const prompt = number === 0 ? STEP_LESSON_REQUEST : STEP_CONTINUE_REQUEST;
          sharedStreams.set(turn.id as string, { ...sharedTurn(turn, PREPARED_STEP), prompt });
        });
      }
    }
    for (const [key, task] of tasks) {
      if ((task.origin === 'source' || task.origin === 'self_created') && !truthy(task.chapter_id) && task.status !== 'replaced')
        sharedTasks.set(key, { ...pick(task, TASK_KEYS), status: 'pending', history: [] });
    }
    for (const task of sharedTasks.values()) if (get(sharedTasks, task.variant_of) === undefined) delete task.variant_of;
    for (const value of (kept.get('key_points') ?? new Map()).values()) {
      value.requests = [];
      for (const point of (value.points as Doc[] | undefined) ?? []) if (get(sharedStreams, point.turn_id) === undefined) delete point.turn_id;
    }
  }
  if (notes) {
    const branches: Records = new Map();
    for (const [key, branch] of pop('web_branches')) {
      const replies = (branch.replies as Doc[] | undefined) ?? [];
      const turns = [branch.turn_id, ...replies.map((r) => r.turn_id)].map((t) => get(streams, t));
      if (truthy(turns[0]) && turns[0]!.status === 'completed') {
        const answered = replies.filter((_, i) => truthy(turns[i + 1]) && turns[i + 1]!.status === 'completed');
        branches.set(key, {
          ...Object.fromEntries(Object.entries(branch).filter(([k]) => !k.startsWith('supplement'))),
          replies: answered,
          status: 'answered',
          from_sender: true,
        });
        for (const turn of [turns[0]!, ...answered.map((r) => streams.get(r.turn_id as string)!)]) sharedStreams.set(turn.id as string, sharedTurn(turn));
      }
    }
    shared.set('web_branches', branches);
    const known = new Set([...sharedStreams.keys(), ...sharedTasks.keys()]);
    const annotations: Records = new Map();
    for (const [key, note] of pop('annotations')) {
      if (['turn_id', 'task_id'].every((field) => !truthy(note[field]) || (typeof note[field] === 'string' && known.has(note[field] as string))))
        annotations.set(key, { ...note, from_sender: true });
    }
    shared.set('annotations', annotations);
  }
  if (!kept.has('course')) kept.set('course', new Map());
  const course = kept.get('course')!;
  if (truthy(profile) && isDoc(profile) && !truthy(course.get('built_for'))) {
    const built = Object.fromEntries(BUILT_FOR.filter((k) => truthy(profile[k])).map((k) => [k, profile[k]]));
    if (Object.keys(built).length) course.set('built_for', built as Doc);
  }
  const out: Row[] = [];
  for (const [namespace, records] of new Map([...kept, ...shared])) for (const [key, value] of records) out.push([namespace, key, pyDumps(value)]);
  return out;
}

/** A lesson's steps as shared: each step written to its end keeps its text as a hidden turn (`written`) that the
 * recipient's Start or Continue reveals, and the plan after the last such step stays a plan. */
function sharedSteps(lesson: Doc, streams: Records): [Doc[], Doc[]] {
  const steps: Doc[] = [];
  const written: Doc[] = [];
  for (const step of (lesson.steps as Doc[] | undefined) ?? []) {
    // A step an imported course has not revealed yet is still `written`, with its turn hidden (prepared).
    const turn = get(streams, truthy(step.turn_id) ? step.turn_id : step.written);
    if (truthy(turn) && turn!.status === 'completed' && (turn!.channel === 'mainline' || turn!.channel === PREPARED_STEP) && written.length === steps.length) {
      steps.push({ ...pick(step, STEP_KEYS), written: turn!.id });
      written.push(turn!);
    } else steps.push({ title: step.title, added: 'added' in step ? step.added : false });
  }
  return [steps, written];
}

/** A shared turn: what the teacher wrote, without its notes about the sender (course memory, a course change). */
function sharedTurn(turn: Doc, channel?: string): Doc {
  const kept = pick(turn, TURN_KEYS);
  for (const field of ['text', 'final_text']) if (typeof kept[field] === 'string') kept[field] = stripMemory(kept[field] as string);
  return { ...kept, channel: channel || turn.channel, record_user: false, metrics: {}, attempts: [], resume_requests: [] };
}

/** What a course's records hold, as the export shows it and the manifest records it. */
export function contents(rows: Iterable<Row>): Record<string, number> {
  const counts: Record<string, number> = { lessons: 0, exercises: 0, notes: 0, questions: 0, evidence: 0 };
  const field: Record<string, string> = { lessons: 'lessons', practice_tasks: 'exercises', annotations: 'notes', web_branches: 'questions', evidence: 'evidence' };
  for (const [namespace, , value] of rows) {
    if (!Object.hasOwn(field, namespace)) continue;
    // A lesson whose first step is only written ahead (ADR 0009) has not started, so it is not counted.
    if (namespace === 'lessons' && !((JSON.parse(value) as Doc).steps as Doc[] | undefined)?.some((s) => truthy(s.turn_id) || truthy(s.written))) continue;
    counts[field[namespace]] += 1;
  }
  return counts;
}

// ---- the old documents of a converted course ---------------------------------------------------------------------

/** Every document of a course in the new format, as the old format stored it: what the converter verified it against.
 * course/schema is the old format it stands for; namespaces Throughline does not know come back verbatim. */
export function oldDocuments(db: Db): Row[] {
  const rows: Row[] = [];
  const mapped = new Set<string>();
  for (const mapping of MAPPINGS) {
    for (const namespace of mapping.namespaces) {
      mapped.add(namespace);
      for (const [key, value] of mapping.read(db, namespace)) rows.push([namespace, key, mapping.raw ? (value as string) : pyDumps(value)]);
      if (namespace === 'course') rows.push(['course', 'schema', pyDumps({ version: CURRENT_OLD_FORMAT })]);
    }
  }
  for (const row of db.all<{ namespace: string; key: string; value: string }>('SELECT namespace, key, value FROM legacy_documents ORDER BY rowid'))
    if (!mapped.has(row.namespace)) rows.push([row.namespace, row.key, row.value]);
  return rows;
}

/** A converted course's documents, read from a consistent snapshot taken beside writers (VACUUM INTO, as the Python
 * export copies the course). */
function snapshot(folder: string, work: string): Row[] {
  const copy = join(work, 'snapshot.sqlite3');
  const live = new Db(join(folder, 'course.sqlite3'));
  try {
    live.run('VACUUM INTO ?', copy);
  } finally {
    live.close();
  }
  const db = new Db(copy, { readonly: true });
  try {
    return oldDocuments(db);
  } finally {
    db.close();
    rmSync(copy, { force: true });
  }
}

function writeDocuments(file: string, rows: Iterable<Row>): void {
  const db = new Db(file, { create: true });
  try {
    db.write(() => {
      db.exec('CREATE TABLE documents (namespace TEXT, key TEXT, value TEXT NOT NULL, PRIMARY KEY(namespace, key))');
      for (const [namespace, key, value] of rows) db.run('INSERT INTO documents VALUES (?, ?, ?)', namespace, key, value);
    });
    db.exec('PRAGMA journal_mode = DELETE');
  } finally {
    db.close();
  }
}

// ---- export ------------------------------------------------------------------------------------------------------

/** What each share level of a course would hold, for the export to show before writing anything. */
export async function summary(folder: string): Promise<Record<Level, Record<string, number>>> {
  folder = resolve(folder);
  await execute(folder, { op: 'course.status' }); // converts first, as an export does
  const work = mkdtempSync(join(dirname(folder), `.${basename(folder)}.summary.`));
  try {
    const rows = snapshot(folder, work);
    return Object.fromEntries(LEVELS.map((level) => [level, contents(share(rows, level))])) as Record<Level, Record<string, number>>;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export interface Exported {
  path: string;
  size: number;
  level: Level;
  title: unknown;
  sources: number;
  contents: Record<string, number>;
}

/** Writes a course at a share level to `destination`; the course may be open meanwhile. */
export async function exportCourse(folder: string, destination: string, level: string = 'everything'): Promise<Exported> {
  if (!(LEVELS as readonly string[]).includes(level)) throw new OperationError('invalid_request', 'level must be route, lessons or everything');
  folder = resolve(folder);
  const status = (await execute(folder, { op: 'course.status' })) as { course: Doc }; // converts an old-format course first
  destination = resolve(destination);
  // Every export builds in a folder of its own beside the destination, so exports overlapping on one destination never
  // touch each other's files, and the finished package still replaces the destination in one rename.
  const work = mkdtempSync(join(dirname(destination), `.${basename(destination)}.`));
  const partial = join(work, 'package.zip');
  const copy = join(work, 'course.sqlite3');
  let manifest: Doc;
  try {
    const all = snapshot(folder, work);
    const rows = share(all, level as Level);
    writeDocuments(copy, rows);
    // Listed after the snapshot: a source registered meanwhile wrote its file before its record, so every source the
    // snapshot holds has its file here.
    const files = listFiles(join(folder, 'sources'))
      .map((path) => relative(folder, path).split(sep).join('/'))
      .filter((name) => ENTRY.test(name))
      .sort();
    const missing = missingSources(rows, new Set(files));
    if (missing.length) throw new OperationError('source_missing', `The course is missing the saved copy of ${missing[0]}; register that source again, then export`);
    // A copy whose bytes no longer match its revision would refuse the import, so the package would be no backup.
    const damaged = damagedSources(rows, folder);
    if (damaged.length) throw new OperationError('source_missing', `The saved copy of ${damaged[0]} is damaged; register that source again, then export`);
    // Attached images travel with the records that use them, which only Everything carries; one whose bytes no longer
    // match its name is left out, as the import would refuse it.
    if (level === 'everything')
      for (const name of [...imagesUsed(rows)].sort()) {
        const path = join(folder, IMAGES, name);
        if (isFile(path) && intact(path)) files.push(`${IMAGES}/${name}`);
      }
    const course = new Map(rows.filter(([namespace]) => namespace === 'course').map(([, key, value]) => [key, JSON.parse(value)]));
    const schema = course.get('schema');
    const preferences = course.get('preferences');
    manifest = {
      format: FORMAT,
      level,
      schema: (isDoc(schema) ? schema.version : undefined) ?? 1,
      throughline: VERSION,
      name: basename(folder),
      title: status.course?.title,
      language: (isDoc(preferences) ? preferences.language : undefined) ?? null,
      contents: contents(rows),
      ...(truthy(course.get('built_for')) ? { built_for: course.get('built_for') } : {}),
      sources: rows
        .filter(([namespace]) => namespace === 'sources')
        .map(([, , value]) => JSON.parse(value) as Doc)
        .map((s) => ({ id: s.id, revision: s.revision, name: fileName(String(s.path)) })),
    };
    const zip = new ZipWriter(partial);
    try {
      zip.add('manifest.json', Buffer.from(JSON.stringify(manifest, null, 1), 'utf8'));
      zip.add('course.sqlite3', readFileSync(copy));
      for (const name of files) zip.add(name, readFileSync(join(folder, name)));
    } finally {
      zip.close();
    }
    const check = new ZipReader(partial);
    try {
      if (!fits(check.entries, statSync(partial).size))
        throw new OperationError('package_too_large', 'This course would make a package Throughline cannot import: larger than ' +
          `${MAX_UNPACKED / 2 ** 30} GB unpacked, or so compressible that an import would take it for a damaged file`);
    } finally {
      check.close();
    }
    renameSync(partial, destination);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return {
    path: destination,
    size: statSync(destination).size,
    level: level as Level,
    title: manifest.title,
    sources: (manifest.sources as unknown[]).length,
    contents: manifest.contents as Record<string, number>,
  };
}

// ---- inspect and import ------------------------------------------------------------------------------------------

/** A package's manifest, checked as an import checks it, for choosing how to import it. */
export function inspectPackage(file: string): Doc {
  const archive = openPackage(file);
  let manifest: Doc;
  try {
    manifest = readManifest(file, archive);
  } finally {
    archive.close();
  }
  return {
    ...Object.fromEntries(['level', 'title', 'name', 'language', 'contents', 'built_for'].map((k) => [k, manifest[k] ?? null])),
    sources: Array.isArray(manifest.sources) ? manifest.sources.length : 0,
    modes: manifest.level === 'everything' ? [...MODES] : [MODES[1]],
  };
}

export interface Imported {
  name: string;
  path: string;
  title: unknown;
  level: Level;
  mode: Mode;
  sources: number;
}

/** Makes a new course in the library at `root` from a package. `continue` (an Everything package's default) takes the
 * course as it was; `fresh` (the default otherwise) starts over at most at the lessons level, and `fresh-with-notes`
 * also keeps the sender's notes and questions to read. The package is untrusted: only known entries are unpacked, and
 * its records are copied into a database made here. */
export async function importPackage(file: string, root: string, options: { name?: string | null; mode?: string | null } = {}): Promise<Imported> {
  root = resolve(root);
  const archive = openPackage(file);
  try {
    const entries = archive.entries;
    const manifest = readManifest(file, archive);
    const packaged = manifest.level as Level;
    const mode = (options.mode || (packaged === 'everything' ? 'continue' : 'fresh')) as Mode;
    if (!(MODES as readonly string[]).includes(mode)) throw new OperationError('invalid_request', 'mode must be continue, fresh or fresh-with-notes');
    if (mode !== 'fresh' && packaged !== 'everything') throw new OperationError('invalid_request', 'Only a package of the whole course can be continued or keep its notes');
    const target = targetPath(root, options.name ?? null, manifest.name);
    const staging = join(ownDir(root), 'imports', randomUUID().replaceAll('-', ''));
    const course = join(staging, 'course');
    try {
      let status: { course: Doc; sources: unknown[] };
      try {
        mkdirSync(course, { recursive: true });
        const packageDb = join(staging, 'package.sqlite3');
        writeFileSync(packageDb, archive.read(entries.find((e) => e.filename === 'course.sqlite3')!));
        const level = mode === 'continue' ? packaged : LEVELS[Math.min(LEVELS.indexOf(packaged), LEVELS.indexOf('lessons'))];
        copyRecords(packageDb, course, level, mode, manifest);
        const courseDb = join(course, 'course.sqlite3');
        const used = new Set([...imagesUsed(readRows(courseDb))].map((name) => `${IMAGES}/${name}`));
        for (const entry of entries) if (entry.filename.startsWith('sources/') || used.has(entry.filename)) unpack(archive, entry, join(course, entry.filename));
        const unpacked = new Set(listFiles(join(course, 'sources')).map((path) => relative(course, path).split(sep).join('/')));
        const missing = missingSources(readRows(courseDb), unpacked);
        if (missing.length) throw new OperationError('invalid_package', `The package is missing the saved copy of ${missing[0]}, so it would import incomplete`);
        status = (await openImported(course)) as typeof status; // converts the course (any older format) and proves it opens
      } catch (error) {
        if (error instanceof ZipError || isSystemError(error)) throw new OperationError('invalid_package', `The package could not be unpacked: ${(error as Error).message}`);
        throw error;
      }
      if (existsSync(target)) throw new OperationError('course_exists', `A course named ${basename(target)} already exists`);
      renameSync(course, target);
      return { name: basename(target), path: target, title: status.course?.title, level: packaged, mode, sources: status.sources.length };
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } finally {
    archive.close();
  }
}

/** Converts a freshly written old-format course and reads its status. The converter keeps the old file as a backup;
 * the Python import migrated in place and kept a backup only when the package's course was of an older format, so a
 * package at the current old format leaves no backup behind. */
async function openImported(course: string): Promise<unknown> {
  let format: number;
  try {
    format = convert(course).format;
  } catch (error) {
    if (error instanceof ConversionError) throw new OperationError(error.code === 'course_too_new' ? 'course_too_new' : 'invalid_package', error.message);
    // A record the converter cannot place is a malformed package, not a bug in the app.
    throw new OperationError('invalid_package', `The package database holds a malformed record: ${(error as Error).message}`);
  }
  if (format === CURRENT_OLD_FORMAT) {
    rmSync(join(course, 'backups', `course-format-${format}.sqlite3`), { force: true });
    try {
      if (!readdirSync(join(course, 'backups')).length) rmSync(join(course, 'backups'), { recursive: true });
    } catch {
      // no backups folder
    }
  }
  return execute(course, { op: 'course.status' });
}

function openPackage(file: string): ZipReader {
  try {
    return new ZipReader(file);
  } catch (error) {
    if (error instanceof ZipError || isSystemError(error)) throw new OperationError('invalid_package', `Not a Throughline course package: ${(error as Error).message}`);
    throw error;
  }
}

function readManifest(file: string, archive: ZipReader): Doc {
  const names = archive.entries.map((e) => e.filename);
  const unexpected = names.find((n) => !ENTRY.test(n));
  if (unexpected !== undefined) throw new OperationError('invalid_package', `The package holds an unexpected entry: ${unexpected}`);
  if (new Set(names).size !== names.length || !names.includes('manifest.json') || !names.includes('course.sqlite3'))
    throw new OperationError('invalid_package', 'The package is incomplete or holds an entry twice');
  if (!fits(archive.entries, statSync(file).size)) throw new OperationError('invalid_package', 'The package would unpack far beyond its size');
  const entry = archive.entries.find((e) => e.filename === 'manifest.json')!;
  if (entry.fileSize > MAX_MANIFEST) throw new OperationError('invalid_package', 'The package manifest is too large');
  let manifest: unknown;
  try {
    manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(archive.read(entry)));
  } catch (error) {
    if (error instanceof ZipError) throw error;
    manifest = null;
  }
  // Python's isinstance(x, int) holds for booleans too.
  const isInt = (value: unknown) => Number.isInteger(value) || typeof value === 'boolean';
  if (!isDoc(manifest) || !isInt(manifest.format) || !isInt(manifest.schema)) throw new OperationError('invalid_package', 'The package manifest is unreadable');
  if (Number(manifest.format) > FORMAT || !(LEVELS as readonly unknown[]).includes(manifest.level))
    throw new OperationError('package_too_new', 'This package was made by a newer version of Throughline; update Throughline to import it');
  if (Number(manifest.schema) > CURRENT_OLD_FORMAT)
    throw new OperationError('course_too_new', `This course was saved by a newer version of Throughline (format ${Number(manifest.schema)}); update Throughline to open it`);
  return manifest;
}

/** The name an import gives a course when none is asked for: the package's, made unique in the library. */
export function suggestedName(root: string, suggested: unknown): string {
  return freeName(root, typeof suggested === 'string' && NAME.test(suggested) ? suggested : 'imported-course');
}

/** The new course's folder: the name asked for, which must be free, or the package's name made unique. */
function targetPath(root: string, name: string | null, suggested: unknown): string {
  const target = coursePath(root, name === null ? suggestedName(root, suggested) : name);
  if (existsSync(target)) throw new OperationError('course_exists', `A course named ${basename(target)} already exists`);
  return target;
}

/** Whether a package of `size` bytes with these entries passes the import's guard against zip bombs. */
function fits(entries: ZipEntry[], size: number): boolean {
  const unpacked = entries.reduce((total, e) => total + e.fileSize, 0);
  return unpacked <= MAX_UNPACKED && unpacked <= Math.max(MAX_RATIO * size, RATIO_FLOOR);
}

/** Whether a stored file's bytes still match the hash that names it, as the import checks (`unpack`). */
function intact(path: string): boolean {
  return basename(path).startsWith(createHash('sha256').update(readFileSync(path)).digest('hex'));
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function listFiles(folder: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      const path = join(dir, name);
      const stat = statSync(path, { throwIfNoEntry: false });
      if (stat?.isDirectory()) walk(path);
      else if (stat?.isFile()) out.push(path);
    }
  };
  walk(folder);
  return out;
}

/** The sources whose saved copy no longer matches the revision that names it. */
function damagedSources(rows: Row[], folder: string): string[] {
  return rows
    .filter(([namespace]) => namespace === 'source_revisions')
    .map(([, , value]) => JSON.parse(value) as Doc)
    .filter((s) => {
      const path = join(folder, 'sources', String(s.source_id ?? 'None'), String(s.revision ?? 'None'));
      try {
        return !intact(path);
      } catch {
        return true; // Python's _intact raises on a missing file; missingSources has refused that already
      }
    })
    .map((s) => fileName(pyStr(s.path || s.source_id)));
}

/** The attached images that records name, wherever in a record they do. */
function imagesUsed(rows: Iterable<Row>): Set<string> {
  const found = new Set<string>();
  for (const [, , value] of rows) for (const match of value.matchAll(new RegExp(IMAGE_NAME, 'g'))) found.add(match[0]);
  return found;
}

/** The sources whose saved copy (`sources/<id>/<revision>`) a course's records name but `present` lacks. */
function missingSources(rows: Iterable<Row>, present: Set<string>): string[] {
  const missing: string[] = [];
  for (const [namespace, , value] of rows) {
    if (namespace !== 'source_revisions') continue;
    const s = JSON.parse(value) as Doc;
    if (!present.has(`sources/${pyStr(s.source_id)}/${pyStr(s.revision)}`)) missing.push(fileName(pyStr(s.path || s.source_id)));
  }
  return missing;
}

const pyStr = (value: unknown) => (value === undefined || value === null ? 'None' : String(value));

/** A course database's records, read only as data: a crafted file is never opened as a course. */
function readRows(file: string): Row[] {
  let db: Db;
  try {
    db = new Db(file, { readonly: true });
  } catch (error) {
    throw new OperationError('invalid_package', `The package database is unreadable: ${(error as Error).message}`);
  }
  try {
    let raw: { namespace: unknown; key: unknown; value: unknown }[];
    try {
      db.run('PRAGMA trusted_schema = OFF');
      if (db.get<{ type: string }>("SELECT type FROM sqlite_master WHERE name = 'documents'")?.type !== 'table')
        throw new OperationError('invalid_package', 'The package database holds no course');
      raw = db.all('SELECT namespace, key, value FROM documents');
    } catch (error) {
      if (error instanceof OperationError) throw error;
      throw new OperationError('invalid_package', `The package database is unreadable: ${(error as Error).message}`);
    }
    return raw.map(({ namespace, key, value }) => {
      if (typeof namespace !== 'string' || typeof key !== 'string' || typeof value !== 'string')
        throw new OperationError('invalid_package', 'The package database holds a malformed record');
      try {
        JSON.parse(value);
      } catch (error) {
        throw new OperationError('invalid_package', `The package database holds a malformed record: ${(error as Error).message}`);
      }
      return [namespace, key, value] as Row;
    });
  } finally {
    db.close();
  }
}

/** Writes one source or image file, refusing one whose bytes do not match the hash that names it. */
function unpack(archive: ZipReader, entry: ZipEntry, path: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const data = archive.read(entry);
  writeFileSync(path, data);
  if (!basename(path).startsWith(createHash('sha256').update(data).digest('hex')))
    throw new OperationError('invalid_package', `${entry.filename} does not match its content`);
}

/** Copies the package's records, as the import takes them, into a new old-format course database. A fresh start is
 * marked as imported, which Studio warns about under Full access. */
function copyRecords(packageDb: string, course: string, level: Level, mode: Mode, manifest: Doc): void {
  // Below Everything the package's records are shared again at the level taken, even when the package holds just that
  // level: Throughline 0.54.0 and earlier left the sender's own lesson requests and the teacher's notes about them in a
  // Route and lessons package, and sharing is unchanged by sharing again.
  const rows = share(readRows(packageDb), level, mode === 'fresh-with-notes');
  const db = new Db(join(course, 'course.sqlite3'), { create: true });
  try {
    db.exec('CREATE TABLE IF NOT EXISTS documents (namespace TEXT, key TEXT, value TEXT NOT NULL, PRIMARY KEY(namespace, key))');
    const put = (key: string, value: unknown) =>
      db.run('INSERT INTO documents VALUES (?, ?, ?) ON CONFLICT(namespace, key) DO UPDATE SET value = excluded.value', 'course', key, pyDumps(value));
    db.write(() => {
      try {
        for (const [namespace, key, value] of rows) db.run('INSERT INTO documents VALUES (?, ?, ?)', namespace, key, value);
      } catch (error) {
        if (/constraint/i.test((error as Error).message)) throw new OperationError('invalid_package', `The package database holds a malformed record: ${(error as Error).message}`);
        throw error;
      }
      const found = db.get<{ value: string }>("SELECT value FROM documents WHERE namespace = 'course' AND key = 'metadata'");
      const metadata = found ? JSON.parse(found.value) : null;
      if (!isDoc(metadata) || typeof metadata.title !== 'string') throw new OperationError('invalid_package', 'The package database holds no course');
      put('metadata', { ...metadata, id: randomUUID() });
      if (mode !== 'continue') put('imported', { title: manifest.title ?? null, level, notes: mode === 'fresh-with-notes', at: Date.now() / 1000 });
    });
    db.exec('PRAGMA journal_mode = DELETE');
  } finally {
    db.close();
  }
}

function isSystemError(error: unknown): boolean {
  return typeof (error as NodeJS.ErrnoException)?.code === 'string' && typeof (error as NodeJS.ErrnoException).errno === 'number';
}

// ---- the commands ------------------------------------------------------------------------------------------------

/** Where a command prints, and how: commands.ts passes cli.ts's pyAsciiJson (importing cli.ts here would wait on its
 * top-level await, which is waiting on this command). */
type Printer = { out: (text: string) => void; json: (value: unknown) => string };

/** Prints a result or an error in the JSON shape of course operations (throughline/commands.py `_answer`). */
async function answer(io: Printer, work: () => Promise<unknown>): Promise<number> {
  try {
    io.out(io.json({ ok: true, result: await work() }));
    return 0;
  } catch (error) {
    if (error instanceof OperationError) {
      io.out(io.json({ ok: false, error: { code: error.code, message: error.message } }));
      return 1;
    }
    throw error;
  }
}

/** `throughline export <course> [--out file] [--level route|lessons|everything]`: the course from the library. */
export function exportCommand(args: { course: string; out?: string; level: string }, root: string, io: Printer): Promise<number> {
  const out = args.out ?? join(process.cwd(), args.course + SUFFIX);
  return answer(io, () => exportCourse(coursePath(root, args.course), out, args.level));
}

/** `throughline import <package> [--name name] [--fresh | --keep-notes]`: a new course in the library. */
export function importCommand(args: { package: string; name?: string; fresh: boolean; keepNotes: boolean }, root: string, io: Printer): Promise<number> {
  const mode = args.keepNotes ? 'fresh-with-notes' : args.fresh ? 'fresh' : null;
  return answer(io, () => importPackage(args.package, root, { name: args.name ?? null, mode }));
}
