// The course library (throughline/library.py, ADR 0022): every course is a folder under the library root holding a
// course.sqlite3. Listing reads each course's summary (cached by its files' stamp); archiving hides a course from the
// list without touching it (.throughline/library.json); deleting moves it to the trash (.throughline/trash/<entry>/),
// from where it can be restored. Nothing here removes a course for good.
//
// A course still in the old format is listed from its old file (read-only) with `convert: "needed"`; it is converted
// when first opened (`openForServing`), with progress on its card, and never by listing.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Db } from '../../core/platform/db';
import { OperationError } from '../../core/course/records';
import { needsConversion } from '../../core/convert/convert';
import { execute } from '../../core/ops/registry';
import '../../core/ops/modules';
import { tryLock, type Lock } from '../../core/platform/lock';
import { locked, readJson, writeJson } from '../userfiles';
import { MOVING, moveCourse } from './moving';
import { NAME, coursePath, ownDir } from './paths';

export function isCourse(path: string): boolean {
  return existsSync(join(path, 'course.sqlite3'));
}

// ---- leases --------------------------------------------------------------------------------------------------------

/** Holds a course for one host (or for setup while it moves it); refused while another holds it. */
export function acquireLease(folder: string): Lock {
  const lease = tryLock(join(folder, '.learning-host.lock'));
  if (!lease) throw new OperationError('host_running', 'Another learning host already owns this course');
  return lease;
}

// ---- summaries -----------------------------------------------------------------------------------------------------

/** How long after a database file was written its stamp is trusted (library.SETTLED). */
const SETTLED_MS = 2000;

/** The course database files' sizes and modification times, or null while a file was written too recently. */
export function stamp(folder: string): string | null {
  const now = Date.now();
  const parts: string[] = [];
  for (const name of ['course.sqlite3', 'course.sqlite3-wal']) {
    try {
      const info = statSync(join(folder, name));
      if (!info.size) {
        parts.push('-');
        continue;
      }
      if (now - info.mtimeMs < SETTLED_MS) return null;
      parts.push(`${info.mtimeMs}:${info.size}`);
    } catch {
      parts.push('-');
    }
  }
  return parts.join('|');
}

export type Summary = Record<string, unknown> & { name: string; path: string };
const summaries = new Map<string, { stamp: string | null; value: Summary }>();

/** What the library shows for one course; reads, never edits. */
export async function summary(folder: string): Promise<Summary> {
  const path = resolve(folder);
  const taken = stamp(path);
  const cached = summaries.get(path);
  if (cached && taken !== null && cached.stamp === taken) return { ...cached.value };
  const value = needsConversion(join(path, 'course.sqlite3')) ? oldSummary(path) : await newSummary(path);
  summaries.set(path, { stamp: taken, value });
  return { ...value };
}

function updated(path: string): number {
  return statSync(join(path, 'course.sqlite3')).mtimeMs / 1000;
}

/** library._summary on a converted course: course.status plus the plan and coverage counts. */
async function newSummary(path: string): Promise<Summary> {
  const status = (await execute(path, { op: 'course.status' })) as Record<string, any>;
  const db = new Db(join(path, 'course.sqlite3'), { readonly: true });
  try {
    const route = db.all<{ id: string; title: string }>('SELECT id, title FROM sections WHERE route_position IS NOT NULL ORDER BY route_position');
    const current = (status.position ?? {}).concept_id;
    const index = route.findIndex((s) => s.id === current);
    return {
      name: basename(path),
      path,
      title: status.course.title,
      sources: status.sources.length,
      concepts: route.length,
      needs_review: needsReview(db),
      current: db.get<{ title: string }>('SELECT title FROM sections WHERE id = ?', current ?? '')?.title ?? null,
      position: index >= 0 ? index + 1 : null,
      goal: (status.profile ?? {}).goal ?? null,
      cover: status.cover ?? null,
      updated: updated(path),
    };
  } finally {
    db.close();
  }
}

/** curriculum.coverage's count of units needing review or unmapped, for the current revision of every source. */
function needsReview(db: Db): number {
  const mapped = new Map<string, string>();
  const byUnit = new Map<string, string[]>();
  for (const c of db.all<{ source_id: string; revision: string; unit_id: string; disposition: string }>('SELECT source_id, revision, unit_id, disposition FROM coverage ORDER BY position')) {
    const k = `${c.source_id}\n${c.revision}\n${c.unit_id}`;
    if (!mapped.has(k)) mapped.set(k, c.disposition);
    const u = `${c.source_id}\n${c.unit_id}`;
    byUnit.set(u, [...(byUnit.get(u) ?? []), c.revision]);
  }
  const read = new Set(db.all<{ k: string }>("SELECT source_id || '\n' || revision || '\n' || page AS k FROM page_readings").map((r) => r.k));
  let count = 0;
  for (const source of db.all<{ id: string; revision: string | null; status: string }>('SELECT id, revision, status FROM sources')) {
    for (const unit of db.all<{ unit_id: string; status: string | null; page: number | null }>(
      'SELECT unit_id, status, page FROM source_units WHERE source_id = ? AND revision = ? ORDER BY position',
      source.id,
      String(source.revision),
    )) {
      let disposition = mapped.get(`${source.id}\n${source.revision}\n${unit.unit_id}`) ?? null;
      if (!disposition && (byUnit.get(`${source.id}\n${unit.unit_id}`) ?? []).some((r) => r !== source.revision)) disposition = 'needs_review';
      const pageRead = unit.page !== null && read.has(`${source.id}\n${source.revision}\n${unit.page}`);
      if (source.status === 'failed' || ((unit.status === 'failed' || unit.status === 'needs_review') && !pageRead)) disposition = 'needs_review';
      if (!disposition || disposition === 'needs_review' || disposition === 'unmapped') count++;
    }
  }
  return count;
}

/** What the library can show of a course not converted yet, read from its old file without changing it. */
function oldSummary(path: string): Summary {
  const db = new Db(join(path, 'course.sqlite3'), { readonly: true });
  try {
    const doc = (namespace: string, key: string) => {
      const row = db.get<{ value: string }>('SELECT value FROM documents WHERE namespace = ? AND key = ?', namespace, key);
      return row ? JSON.parse(row.value) : null;
    };
    // A course from a newer Throughline is refused, as opening it would be.
    const format = Number((doc('course', 'schema') ?? {}).version ?? 1);
    if (format > 7) throw new OperationError('course_too_new', `This course was saved by a newer version of Throughline (format ${format}); update Throughline to open it`);
    const model = doc('curriculum', 'model') ?? {};
    const position = doc('course', 'position') ?? {};
    const route: string[] = Array.isArray(model.route) ? model.route : [];
    const concepts: Record<string, any>[] = Array.isArray(model.concepts) ? model.concepts : [];
    const sources = Number(db.get<{ n: number }>("SELECT count(*) AS n FROM documents WHERE namespace = 'sources'")?.n ?? 0);
    return {
      name: basename(path),
      path,
      title: (doc('course', 'metadata') ?? {}).title ?? basename(path),
      sources,
      concepts: route.length,
      needs_review: 0,
      current: concepts.find((c) => c.id === position.concept_id)?.title ?? null,
      position: route.includes(position.concept_id) ? route.indexOf(position.concept_id) + 1 : null,
      goal: (doc('course', 'profile') ?? {}).goal ?? null,
      cover: doc('course', 'cover'),
      updated: updated(path),
      convert: 'needed',
    };
  } finally {
    db.close();
  }
}

/** Every course in the library, most recently studied first, an archived one marked `archived`. A course that cannot be
 * read is listed with `error` and never hides the others. */
export async function listCourses(root: string): Promise<Summary[]> {
  if (!existsSync(root) || !statSync(root).isDirectory()) return [];
  const hidden = archived(root);
  const out: Summary[] = [];
  for (const name of readdirSync(root).sort()) {
    const path = resolve(root, name);
    try {
      if (!statSync(path).isDirectory() || !isCourse(path)) continue;
    } catch {
      continue;
    }
    try {
      out.push(await summary(path));
    } catch (error) {
      const message = error instanceof OperationError ? error.message : `${(error as Error).name}: ${(error as Error).message}`;
      out.push({ name, path, error: message });
    }
  }
  for (const course of out) course.archived = hidden.has(course.name);
  assignInks(root, out);
  return out.sort((a, b) => Number(b.updated ?? 0) - Number(a.updated ?? 0));
}

/**
 * Each course's ink (`web/src/lib/courseColour.ts`, ten of them), kept by folder name in the library's own file. A
 * course listed without one is given the ink fewest other courses wear, so a library's courses tell apart at a glance;
 * once given, it stays. A course that had a colour before (from its title) keeps that one when it is free, so nothing
 * changes for a library whose colours were already apart.
 */
const INK_COUNT = 10;
const titleInk = (title: string) => Array.from(title.normalize('NFKC').toLowerCase().trim()).reduce((slot, c) => (slot + c.codePointAt(0)!) % 6, 0);

export function inks(root: string): Record<string, number> {
  const found = readJson(settingsFile(root))?.inks;
  if (!found || typeof found !== 'object' || Array.isArray(found)) return {};
  return Object.fromEntries(Object.entries(found).filter(([, v]) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < INK_COUNT)) as Record<string, number>;
}

/** Gives a course its ink, or forgets it (`null`). */
function setInk(root: string, name: string, ink: number | null): void {
  const target = settingsFile(root);
  locked(target, () => {
    const next = { ...inks(root) };
    if (ink === null) delete next[name];
    else next[name] = ink;
    writeJson(target, { inks: next });
  });
}

function assignInks(root: string, courses: Summary[]): void {
  const target = settingsFile(root);
  let given = inks(root);
  const missing = courses.filter((c) => !c.error && given[c.name] === undefined);
  if (missing.length) {
    given = locked(target, () => {
      const kept = inks(root);
      const present = new Set(courses.map((c) => c.name));
      const next: Record<string, number> = Object.fromEntries(Object.entries(kept).filter(([name]) => present.has(name)));
      // Oldest first, so the courses a learner has had longest keep the colours they know.
      for (const course of [...courses].filter((c) => !c.error).sort((a, b) => Number(a.updated ?? 0) - Number(b.updated ?? 0))) {
        if (next[course.name] !== undefined) continue;
        const used = Array.from({ length: INK_COUNT }, (_, ink) => Object.values(next).filter((v) => v === ink).length);
        const fewest = Math.min(...used);
        const own = titleInk(String(course.title ?? course.name));
        next[course.name] = used[own] === fewest ? own : used.indexOf(fewest);
      }
      writeJson(target, { inks: next });
      return next;
    });
  }
  for (const course of courses) if (given[course.name] !== undefined) course.ink = given[course.name];
}

export function forget(folder: string): void {
  summaries.delete(resolve(folder));
}

// ---- archive -------------------------------------------------------------------------------------------------------

const settingsFile = (root: string) => join(ownDir(root), 'library.json');

export function archived(root: string): Set<string> {
  const names = readJson(settingsFile(root))?.archived;
  return new Set(Array.isArray(names) ? names.filter((n): n is string => typeof n === 'string') : []);
}

function changeArchived(root: string, change: (names: Set<string>) => Set<string>): void {
  const target = settingsFile(root);
  locked(target, () => writeJson(target, { archived: [...change(archived(root))].sort() }));
}

export function setArchived(root: string, name: string, value: boolean) {
  if (!isCourse(coursePath(root, name))) throw new OperationError('unknown_course', `No course named ${name} in ${root}`);
  changeArchived(root, (names) => {
    const next = new Set(names);
    if (value) next.add(name);
    else next.delete(name);
    return next;
  });
  return { name, archived: !!value };
}

// ---- trash ---------------------------------------------------------------------------------------------------------

export const trashDir = (root: string) => join(ownDir(root), 'trash');
const ENTRY = /^\d{8}-\d{6}-[0-9a-f]{6}$/;

/** `base`, or `base-2`, `base-3`… when a course of that name is already in the library. */
export function freeName(root: string, base: string): string {
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? base : `${base.slice(0, 60)}-${n}`;
    if (!existsSync(join(root, candidate))) return candidate;
  }
  throw new OperationError('course_exists', `Courses named ${base} already exist; choose a name`);
}

async function titleOf(path: string): Promise<string | null> {
  try {
    return ((await summary(path)).title as string) ?? null;
  } catch {
    return null;
  }
}

function entryName(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${randomBytes(3).toString('hex')}`;
}

/** Moves a course to the trash. Refused while another host holds it; the caller closes its own first. */
export async function trash(root: string, name: string) {
  const path = coursePath(root, name);
  if (!isCourse(path)) throw new OperationError('unknown_course', `No course named ${name} in ${root}`);
  const title = await titleOf(path);
  acquireLease(path).release(); // released before the move, which Windows refuses for an open file
  const entry = entryName();
  const folder = join(trashDir(root), entry);
  const ink = inks(root)[name];
  // The course's colour goes with it, so a course brought back wears the colour it had.
  const record = { name, title, deleted: Date.now() / 1000, ...(ink === undefined ? {} : { ink }) };
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'deleted.json'), JSON.stringify(record, null, 2));
    moveCourse(path, join(folder, name), 'The course could not be moved to the trash');
  } catch (error) {
    rmSync(folder, { recursive: true, force: true });
    if (error instanceof OperationError) throw error;
    throw new OperationError('course_in_use', `The course could not be moved to the trash: ${(error as Error).message}`);
  }
  forget(path);
  if (archived(root).has(name)) changeArchived(root, (names) => new Set([...names].filter((n) => n !== name)));
  if (ink !== undefined) setInk(root, name, null);
  return { id: entry, path: join(folder, name), ...record };
}

function entryOf(root: string, entry: string) {
  if (typeof entry !== 'string' || !ENTRY.test(entry)) throw new OperationError('unknown_deleted_course', 'This course is no longer in the trash');
  const folder = join(trashDir(root), entry);
  let record: Record<string, unknown> | null = null;
  try {
    record = JSON.parse(readFileSync(join(folder, 'deleted.json'), 'utf8'));
  } catch {
    record = null;
  }
  const name = record && typeof record === 'object' ? record.name : null;
  if (typeof name !== 'string' || !NAME.test(name) || !isCourse(join(folder, name)))
    throw new OperationError('unknown_deleted_course', 'This course is no longer in the trash');
  const ink = Number.isInteger(record!.ink) ? (record!.ink as number) : undefined;
  return { folder, record: { id: entry, name, title: record!.title ?? null, deleted: record!.deleted ?? null, path: join(folder, name) }, ink };
}

/** The deleted courses waiting in the trash, most recently deleted first. */
export function trashed(root: string) {
  const folder = trashDir(root);
  if (!existsSync(folder)) return [];
  const found = [];
  for (const name of readdirSync(folder)) {
    try {
      found.push(entryOf(root, name).record);
    } catch {
      // not a deleted course: something the learner put there, or one emptied by hand
    }
  }
  return found.sort((a, b) => (a.id < b.id ? 1 : -1));
}

/** Puts a deleted course back under its old name, or a free one when that is taken now. */
export function restore(root: string, entry: string) {
  const { folder, record, ink } = entryOf(root, entry);
  const target = join(resolve(root), freeName(root, record.name));
  renameSync(join(folder, record.name), target);
  if (ink !== undefined) setInk(root, basename(target), ink);
  rmSync(join(target, MOVING), { force: true });
  rmSync(folder, { recursive: true, force: true });
  return { ...record, name: basename(target), path: target, trash_path: record.path };
}
