// Sources (throughline/sources.py) and page readings (throughline/readings.py): registering documents as immutable
// snapshots by content hash, reading them back with their page readings overlaid, searching their text, Codex's
// readings of PDF pages with their figures, and pages drawn as PNG (throughline/pages.py, here through PDFium).
//
// Semantics, error codes and the JSON shapes are the Python app's. Two differences, both from replacing pypdf:
//   - New PDF revisions get PDFium's text (\r\n made \n). Stored revisions keep their pypdf text. docs/rewrite.md
//     records how the two differ on a real course and what that means for search and highlights.
//   - PDF support is always present, so `renderer_unavailable` no longer occurs.

import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, basename, dirname, join, resolve, relative, isAbsolute } from 'node:path';
import type { Doc } from '../db/record';
import { readFigure, readRevision, readSource } from '../convert/mappings';
import { OperationError, type Records } from '../course/records';
import { PdfDocument, withPdf } from '../platform/pdf';
import { pyLen, pyLower, pySplit, pySplitlines, pyStrip } from '../course/pystr';
import type { OpContext, Operations } from './registry';

const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');

// ---- snapshots ------------------------------------------------------------------------------------------------------

/** Documents that are not text: Codex converts them to PDF and registers the PDF with `converted_from` (ADR 0015). */
export const CONVERTED = new Set([
  '.doc', '.docx', '.dot', '.dotx', '.odt', '.rtf', '.pages', '.ppt', '.pptx', '.pps', '.ppsx', '.odp', '.key',
  '.xls', '.xlsx', '.ods', '.numbers', '.epub',
]);

/** os.path.normcase: case and separators folded on Windows only. */
export function normcase(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase().replaceAll('/', '\\') : path;
}

/** A text file's content, or null for binary data. UTF-8 (with or without a byte order mark) and UTF-16 with one. */
export function textOf(data: Uint8Array): string | null {
  let text: string;
  if ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff)) {
    text = new TextDecoder(data[0] === 0xff ? 'utf-16le' : 'utf-16be', { fatal: true }).decode(data.subarray(2));
  } else if (data.includes(0)) {
    return null;
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(data);
    } catch {
      throw new Error('Text sources must be UTF-8: save the file as UTF-8 and register it again');
    }
  }
  return text.includes('\x00') ? null : text;
}

/** The units of a document: a PDF's pages, or a text file's lines. */
export function extract(path: string, data: Uint8Array): Doc[] {
  const suffix = extname(path).toLowerCase();
  if (suffix === '.pdf') {
    const doc = PdfDocument.fromBytes(data);
    try {
      const units: Doc[] = [];
      for (let n = 1; n <= doc.pageCount; n++) {
        try {
          const text = doc.text(n - 1);
          units.push({ id: `page-${n}`, locator: { page: n }, text, status: pyStrip(text) ? 'read' : 'needs_review', verification: 'pending' });
        } catch (error) {
          units.push({ id: `page-${n}`, locator: { page: n }, text: '', status: 'failed', error: String((error as Error).message ?? error), verification: 'pending' });
        }
      }
      return units;
    } finally {
      doc.close();
    }
  }
  if (CONVERTED.has(suffix)) throw new Error(`${suffix} files are not read directly: convert to PDF and register the PDF with converted_from`);
  const text = textOf(data);
  if (text === null) throw new Error('Supported sources are PDF or text files: convert other documents to PDF first');
  return pySplitlines(text).map((line, i) => ({ id: `line-${i + 1}`, locator: { line: i + 1 }, text: line }));
}

/** Stores the exact bytes under their hash; a crash never leaves a truncated snapshot behind. */
export function writeSnapshot(folder: string, revision: string, data: Uint8Array): void {
  const target = join(folder, revision);
  try {
    if (sha256(readFileSync(target)) === revision) return;
  } catch {
    // not there yet
  }
  mkdirSync(folder, { recursive: true });
  const temporary = join(folder, `.${revision}.${process.pid}.tmp`);
  try {
    writeFileSync(temporary, data);
    renameSync(temporary, target);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function convertedFrom(raw: unknown): Doc {
  if (typeof raw !== 'string' || !raw) throw new OperationError('invalid_request', 'converted_from must be the path of the original document');
  const path = pyResolve(raw);
  let data: Uint8Array;
  try {
    data = readFileSync(path);
  } catch (error) {
    throw new OperationError('invalid_request', `converted_from must be a readable file: ${osError(error, path)}`);
  }
  return { path, revision: sha256(data) };
}

/** An OSError's message as Python shows it, near enough: "[Errno 2] No such file or directory: '<path>'". */
function osError(error: unknown, path: string): string {
  const e = error as NodeJS.ErrnoException;
  const messages: Record<string, [number, string]> = {
    ENOENT: [2, 'No such file or directory'],
    EACCES: [13, 'Permission denied'],
    EISDIR: [21, 'Is a directory'],
    ENOTDIR: [20, 'Not a directory'],
  };
  const known = e?.code ? messages[e.code] : undefined;
  return known ? `[Errno ${known[0]}] ${known[1]}: '${path}'` : String(e?.message ?? error);
}

/** pathlib's Path.resolve(): absolute, with symbolic links resolved as far as the path exists. */
export function pyResolve(raw: string): string {
  const path = resolve(raw);
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(pyResolve(parent), basename(path));
  }
}

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

// ---- reading the stored records ---------------------------------------------------------------------------------------

export function getSource(r: Records, id: unknown): Doc | null {
  if (typeof id !== 'string') return null;
  const row = r.db.get<Record<string, never>>('SELECT * FROM sources WHERE id = ?', id);
  return row ? readSource(row) : null;
}

export function listSources(r: Records): Doc[] {
  return r.db.all<Record<string, never>>('SELECT * FROM sources ORDER BY id').map(readSource);
}

export function getRevision(r: Records, sourceId: string, revision: unknown): Doc | null {
  return typeof revision === 'string' ? readRevision(r.db, sourceId, revision) : null;
}

/** The pages a revision has: units with a page locator, counted as readings._snapshot counts them. */
function pageCount(r: Records, sourceId: string, revision: string): number {
  return Number(r.db.get<{ n: number }>('SELECT count(*) AS n FROM source_units WHERE source_id = ? AND revision = ? AND page IS NOT NULL', sourceId, revision)?.n ?? 0);
}

/** Recomputes a revision's derived page counts (pages, pages_read, problem_pages), which the live copy sends. */
function refreshCounts(r: Records, sourceId: string, revision: string): void {
  r.db.run(
    `UPDATE source_revisions SET
       pages = (SELECT count(*) FROM source_units u WHERE u.source_id = ?1 AND u.revision = ?2 AND u.page IS NOT NULL),
       pages_read = (SELECT count(*) FROM page_readings p WHERE p.source_id = ?1 AND p.revision = ?2),
       problem_pages = (SELECT count(*) FROM page_readings p WHERE p.source_id = ?1 AND p.revision = ?2 AND json_array_length(coalesce(p.problems, '[]')) > 0)
     WHERE source_id = ?1 AND revision = ?2`,
    sourceId,
    revision,
  );
}

// ---- source.register, source.read, source.units, source.search -------------------------------------------------------

/** The source whose file is gone from where it was registered and whose current content is `revision`: the same
 * document, moved on this computer or registered on another one before the course was imported (ADR 0020). */
function moved(r: Records, revision: string): Doc | undefined {
  return listSources(r).find((s) => s.revision === revision && !isFile(s.path as string));
}

export function register(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const raw = request.path;
  if (typeof raw !== 'string' || !raw) throw new OperationError('invalid_request', 'path must be a nonempty string');
  const path = pyResolve(raw);
  let sourceId = 'src-' + sha256(normcase(path)).slice(0, 24);
  let previous = getSource(r, sourceId);
  let data: Uint8Array | null = null;
  let error: string | null = null;
  try {
    data = readFileSync(path);
  } catch (e) {
    error = osError(e, path);
  }
  const revision = data !== null ? sha256(data) : null;
  const found = previous === null && revision ? moved(r, revision) : undefined;
  if (found) {
    sourceId = found.id as string;
    previous = found;
  }
  const before = previous ?? {};
  const original = 'converted_from' in request ? convertedFrom(request.converted_from) : (before.converted_from as Doc | undefined);
  const source: Doc = {
    id: sourceId,
    path,
    revision: before.revision ?? null,
    status: 'failed',
    verification: 'pending',
    errors: [],
    ...(original ? { converted_from: original } : {}),
  };
  if (data === null) {
    source.errors = [error];
    r.put('sources', sourceId, source);
    return { source };
  }
  source.revision = revision;
  let units: Doc[];
  try {
    // A revision registered before keeps its units: its text was extracted once, and a PDF registered by the Python app
    // keeps pypdf's text rather than PDFium's (spec: existing documents keep their stored text).
    const stored = getRevision(r, sourceId, revision);
    units = stored && (stored.units as Doc[]).length ? (stored.units as Doc[]) : extract(path, data);
    source.status = units.length && units.every((u) => (u.status ?? 'read') === 'read') ? 'read' : 'needs_review';
    source.errors = units.filter((u) => 'error' in u).map((u) => u.error);
  } catch (e) {
    units = [];
    source.errors = [String((e as Error).message ?? e)];
  }
  const snapshot: Doc = {
    source_id: sourceId,
    revision,
    path,
    status: source.status,
    verification: 'pending',
    units,
    errors: source.errors,
    ...(original ? { converted_from: original } : {}),
  };
  writeSnapshot(join(ctx.folder, 'sources', sourceId), revision!, data);
  r.put('source_revisions', `${sourceId}:${revision}`, snapshot, new Map([['page_readings', new Map()]]));
  refreshCounts(r, sourceId, revision!);
  r.put('sources', sourceId, source);
  return { source, ...(found ? { moved_from: found.path } : {}) };
}

export function read(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const sourceId = request.source_id;
  const source = getSource(r, sourceId);
  if (source === null) throw new OperationError('unknown_source', String(sourceId ?? 'None'));
  const revision = 'revision' in request ? request.revision : source.revision;
  const snapshot = getRevision(r, sourceId as string, revision);
  if (snapshot === null) throw new OperationError('unknown_revision', String(revision ?? 'None'));
  return sourceView(r, snapshot);
}

/** A source unit as the teacher reads it: its page's reading in place of its extracted text (curriculum.source_unit). */
export function sourceUnit(r: Records, ref: unknown): Doc {
  if (!isDoc(ref) || ['source_id', 'revision', 'unit_id'].some((k) => typeof ref[k] !== 'string'))
    throw new OperationError('invalid_reference', 'Source reference requires source_id, revision and unit_id');
  const { source_id, revision, unit_id } = ref as Record<string, string>;
  const row = r.db.get<Record<string, never>>('SELECT * FROM source_units WHERE source_id = ? AND revision = ? AND unit_id = ?', source_id, revision, unit_id);
  if (!row || !r.db.get('SELECT 1 FROM source_revisions WHERE source_id = ? AND revision = ?', source_id, revision))
    throw new OperationError('invalid_reference', 'Unknown source revision or unit');
  const snapshot = readRevision(r.db, source_id, revision)!;
  const unit = (snapshot.units as Doc[]).find((u) => u.id === unit_id)!;
  return structuredClone(overlay(unit, unitReading(r, source_id, revision, unit)));
}

function units(ctx: OpContext, request: Doc): Doc {
  const refs = request.refs;
  if (!Array.isArray(refs)) throw new OperationError('invalid_request', 'refs must be a list');
  return { sources: refs.map((ref) => ({ ...(ref as Doc), unit: sourceUnit(ctx.records, ref) })) };
}

/** Units of each source's current revision whose text holds every word of `query`, ignoring case: each with an excerpt
 * around its first match and how many times the words occur (`matches`). The `limit` units with the most matches are
 * returned, in source and unit order between equals; `more` says whether others were left out. */
export function search(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const query = request.query;
  if (typeof query !== 'string') throw new OperationError('invalid_request', 'query must be a string');
  const terms = pySplit(pyLower(query));
  const limit = 'limit' in request ? request.limit : 50;
  if (!isInt(limit) || typeof limit === 'boolean' || limit < 1) throw new OperationError('invalid_request', 'limit must be a positive integer');
  type Found = { matches: number; source: Doc; unit: { unit_id: string; locator: unknown }; text: string; lowered: string };
  const found: Found[] = [];
  if (terms.length) {
    for (const source of listSources(r)) {
      // Plain column reads: the snapshot as the old store held it would rebuild every unit's document.
      const rows = r.db.all<{ unit_id: string; text: string | null; data: string | null }>(
        'SELECT unit_id, text, data FROM source_units WHERE source_id = ? AND revision IS ? ORDER BY position',
        source.id as string,
        (source.revision as string | null) ?? null,
      );
      for (const row of rows) {
        const text = row.text ?? '';
        const lowered = pyLower(text);
        if (pyLen(lowered) !== pyLen(text) || !terms.every((t) => lowered.includes(t))) continue;
        const data = row.data ? (JSON.parse(row.data) as Doc) : {};
        found.push({ matches: terms.reduce((n, t) => n + count(lowered, t), 0), source, unit: { unit_id: row.unit_id, locator: data.locator }, text, lowered });
      }
    }
  }
  const ordered = found.map((f, i) => [f, i] as const).sort(([a, i], [b, j]) => b.matches - a.matches || i - j).map(([f]) => f);
  return {
    units: ordered.slice(0, limit).map(({ matches, source, unit, text, lowered }) => ({
      source_id: source.id,
      revision: source.revision,
      unit_id: unit.unit_id,
      path: source.path,
      locator: unit.locator ?? null,
      excerpt: excerpt(text, lowered.indexOf(terms[0]), terms[0].length),
      matches,
    })),
    more: found.length > limit,
  };
}

/** str.count: non-overlapping occurrences. */
function count(text: string, term: string): number {
  let n = 0;
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length)) n++;
  return n;
}

/** The text around a match, cut at spaces, with ellipses where it was cut (sources.excerpt). Positions are in UTF-16
 * units, as `lowered.indexOf` gave them; the cut points are spaces, so a code point is never split. */
export function excerpt(text: string, at: number, length: number, before = 60, after = 160): string {
  // Python counts in code points; convert the window to UTF-16 offsets around `at`.
  const points = Array.from(text);
  const atPoint = Array.from(text.slice(0, at)).length;
  const lengthPoints = Array.from(text.slice(at, at + length)).length;
  let start = Math.max(0, atPoint - before);
  let end = Math.min(points.length, atPoint + lengthPoints + after);
  if (start) {
    const space = points.indexOf(' ', start);
    start = space >= 0 && space < atPoint ? space + 1 : start;
  }
  if (end < points.length) {
    let space = -1;
    for (let i = end - 1; i >= atPoint + lengthPoints; i--)
      if (points[i] === ' ') {
        space = i;
        break;
      }
    end = space >= 0 ? space : end;
  }
  return (start ? '…' : '') + pySplit(points.slice(start, end).join('')).join(' ') + (end < points.length ? '…' : '');
}

// ---- readings -------------------------------------------------------------------------------------------------------

export const RENDERS = 'page_images'; // the course folder where rendered pages and crops are written
const MAX_PAGES = 100; // pages in one save or render request, a sanity limit
const MAX_FIGURES = 30; // figures on one page, a sanity limit
export const SIZE = 1800; // pixels on the long side of a page as the reader shows it
const MIN_SIZE = 200;
const MAX_SIZE = 4000;

export const readingKey = (sourceId: string, revision: string, page: number) => `${sourceId}:${revision}:${String(page).padStart(6, '0')}`;
export const figureId = (sourceId: string, revision: string, page: number, index: number) => 'fig-' + sha256(`${sourceId}:${revision}:${page}:${index}`).slice(0, 10);

/** A box on a page as [left, top, right, bottom], fractions of the page's width and height from its top left. */
export function validBox(box: unknown): box is number[] {
  return (
    Array.isArray(box) &&
    box.length === 4 &&
    box.every((v) => typeof v === 'number' && v >= 0 && v <= 1) &&
    box[0] < box[2] &&
    box[1] < box[3]
  );
}

/** The source and revision a request names (its current revision by default), which must be a PDF. */
function pdfSnapshot(r: Records, request: Doc): [string, string, number] {
  const sourceId = request.source_id;
  const source = typeof sourceId === 'string' ? getSource(r, sourceId) : null;
  if (source === null) throw new OperationError('unknown_source', String(sourceId ?? 'None'));
  const revision = 'revision' in request ? request.revision : source.revision;
  const row = typeof revision === 'string' ? r.db.get<{ path: string }>('SELECT path FROM source_revisions WHERE source_id = ? AND revision = ?', sourceId as string, revision) : null;
  if (!row) throw new OperationError('unknown_revision', String(revision ?? 'None'));
  if (extname(row.path).toLowerCase() !== '.pdf') throw new OperationError('invalid_request', 'Only PDF sources are read as pages; a text source is already exact');
  return [sourceId as string, revision as string, pageCount(r, sourceId as string, revision as string)];
}

function textField(value: unknown, field: string, required = false): string {
  if ((value === null || value === undefined) && !required) return '';
  if (typeof value !== 'string' || (required && !pyStrip(value)))
    throw new OperationError('invalid_reading', `${field} must be ${required ? 'a nonempty' : 'a'} string`);
  return pyStrip(value);
}

function figuresOf(raw: unknown, page: number): Doc[] {
  if (!Array.isArray(raw) || raw.length > MAX_FIGURES) throw new OperationError('invalid_reading', `figures on page ${page} must be a list of at most ${MAX_FIGURES}`);
  return raw.map((item) => {
    if (!isDoc(item)) throw new OperationError('invalid_reading', `each figure on page ${page} must be an object`);
    if (!validBox(item.box))
      throw new OperationError('invalid_reading', `a figure on page ${page} needs box [left, top, right, bottom], fractions of the page from its top left`);
    return {
      label: textField(item.label, 'label'),
      caption: textField(item.caption, 'caption'),
      description: textField(item.description, 'description', true),
      box: (item.box as number[]).map(Number),
    };
  });
}

/** How alike two boxes are: (how much of their union they share, how much of the smaller one the other covers). */
function overlap(a: number[], b: number[]): [number, number] {
  const width = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const height = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (width <= 0 || height <= 0) return [0, 0];
  const shared = width * height;
  const first = (a[2] - a[0]) * (a[3] - a[1]);
  const second = (b[2] - b[0]) * (b[3] - b[1]);
  return [shared / (first + second - shared), shared / Math.min(first, second)];
}

/** Python's casefold, near enough for labels: lower case with ß as ss. */
const casefold = (s: string) => s.toLowerCase().replaceAll('ß', 'ss');

/** {new position: old figure} for the figures a new reading of a page finds again (readings._same_figures). */
function sameFigures(old: Doc[], fresh: Doc[]): Map<number, Doc> {
  const found = new Map<number, Doc>();
  const taken = new Set<string>();
  const label = (f: Doc) => casefold(pySplit(f.label as string).join(' '));
  const tally = (list: Doc[]) => {
    const c = new Map<string, number>();
    for (const f of list) c.set(label(f), (c.get(label(f)) ?? 0) + 1);
    return c;
  };
  const oldLabels = tally(old);
  const newLabels = tally(fresh);
  fresh.forEach((figure, i) => {
    const l = label(figure);
    if (l && oldLabels.get(l) === 1 && newLabels.get(l) === 1) {
      const match = old.find((f) => label(f) === l)!;
      found.set(i, match);
      taken.add(match.id as string);
    }
  });
  // (shared, cover, -i, id), sorted descending as Python sorts tuples.
  const pairs: [number, number, number, string][] = [];
  fresh.forEach((figure, i) => {
    if (found.has(i)) return;
    for (const f of old) {
      if (taken.has(f.id as string)) continue;
      if (label(figure) && label(f) && label(figure) !== label(f)) continue;
      pairs.push([...overlap(figure.box as number[], f.box as number[]), -i, f.id as string]);
    }
  });
  pairs.sort((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2] || (a[3] < b[3] ? 1 : a[3] > b[3] ? -1 : 0));
  const byId = new Map(old.map((f) => [f.id as string, f]));
  for (const [shared, cover, negative, fid] of pairs) {
    const i = -negative;
    if (cover >= 0.5 && shared >= 0.25 && !found.has(i) && !taken.has(fid)) {
      found.set(i, byId.get(fid)!);
      taken.add(fid);
    }
  }
  return found;
}

/** Store readings of pages of one revision (readings.save). */
export function saveReadings(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const [sourceId, revision, pages] = pdfSnapshot(r, request);
  const readings = request.readings;
  if (!Array.isArray(readings) || readings.length < 1 || readings.length > MAX_PAGES)
    throw new OperationError('invalid_request', `readings must list 1 to ${MAX_PAGES} pages`);
  const checked = new Map<number, Doc>();
  for (const reading of readings) {
    const page = isDoc(reading) ? reading.page : undefined;
    if (!isInt(page) || page < 1 || page > pages) throw new OperationError('invalid_reading', `page must be a page number from 1 to ${pages}`);
    if (checked.has(page)) throw new OperationError('invalid_reading', `page ${page} is given twice`);
    const problems = 'problems' in (reading as Doc) ? (reading as Doc).problems : [];
    if (!Array.isArray(problems) || problems.some((p) => typeof p !== 'string' || !pyStrip(p)))
      throw new OperationError('invalid_reading', `problems on page ${page} must be a list of nonempty strings`);
    checked.set(page, {
      source_id: sourceId,
      revision,
      page,
      text: textField((reading as Doc).text, 'text'),
      figures: figuresOf('figures' in (reading as Doc) ? (reading as Doc).figures : [], page),
      problems: (problems as string[]).map(pyStrip),
    });
  }
  const now = Date.now() / 1000;
  for (const [page, reading] of checked) {
    // Every figure the page has had, so one an earlier reading left out gets its id back when it is found again.
    const old = r.db
      .all<Record<string, never>>('SELECT * FROM figures WHERE source_id = ? AND revision = ? AND page = ? ORDER BY id', sourceId, revision, page)
      .map(readFigure);
    const same = sameFigures(old, reading.figures as Doc[]);
    let index = Math.max(0, ...old.map((f) => f.index as number));
    const figures = new Map<string, unknown>();
    (reading.figures as Doc[]).forEach((figure, position) => {
      let number: number;
      const match = same.get(position);
      if (match) {
        figure.id = match.id;
        number = match.index as number;
      } else {
        index += 1;
        figure.id = figureId(sourceId, revision, page, index);
        number = index;
      }
      const record = { ...figure, source_id: sourceId, revision, page, index: number };
      r.put('figures', figure.id as string, record);
      figures.set(figure.id as string, record);
    });
    r.put('page_readings', readingKey(sourceId, revision, page), { ...reading, read_at: now }, new Map([['figures', figures]]));
  }
  refreshCounts(r, sourceId, revision);
  return { saved: [...checked.keys()].sort((a, b) => a - b), readings: summary(r, sourceId, revision, pages) };
}

/** {page: has problems} for one revision's readings. */
function readPages(r: Records, sourceId: string, revision: string): Map<number, boolean> {
  return new Map(
    r.db
      .all<{ page: number; problems: string | null }>('SELECT page, problems FROM page_readings WHERE source_id = ? AND revision = ?', sourceId, revision)
      .map((row) => [Number(row.page), !!row.problems && (JSON.parse(row.problems) as unknown[]).length > 0]),
  );
}

function ranges(numbers: Iterable<number>): number[][] {
  const spans: number[][] = [];
  for (const n of [...numbers].sort((a, b) => a - b)) {
    if (spans.length && spans[spans.length - 1][1] === n - 1) spans[spans.length - 1][1] = n;
    else spans.push([n, n]);
  }
  return spans;
}

/** How much of a revision is read: page count, pages read, and the unread pages and pages with problems as ranges. */
export function summary(r: Records, sourceId: string, revision: string, count: number, done = readPages(r, sourceId, revision)): Doc {
  const unread: number[] = [];
  for (let p = 1; p <= count; p++) if (!done.has(p)) unread.push(p);
  return { pages: count, read: done.size, unread: ranges(unread), problems: ranges([...done].filter(([, problems]) => problems).map(([p]) => p)) };
}

/** A source unit as the teacher reads it: the page's reading in place of its extracted text, when there is one. */
export function overlay(unit: Doc, reading: Doc | null): Doc {
  if (!reading) return unit;
  const shown: Doc = { ...unit, text: reading.text, status: 'read', verification: 'verified', reading: true };
  const figures = reading.figures as Doc[];
  if (figures?.length) shown.figures = figures.map((f) => Object.fromEntries(['id', 'label', 'caption', 'description'].filter((k) => f[k]).map((k) => [k, f[k]])));
  const problems = reading.problems as unknown[];
  if (problems?.length) shown.problems = [...problems];
  return shown;
}

export function unitReading(r: Records, sourceId: string, revision: string, unit: Doc): Doc | null {
  const page = isDoc(unit.locator) ? unit.locator.page : undefined;
  return isInt(page) ? r.reading(sourceId, revision, page) : null;
}

/** A snapshot as `source.read` returns it: units overlaid with their readings and, for a PDF, what is read. */
export function sourceView(r: Records, snapshot: Doc): Doc {
  if (extname(snapshot.path as string).toLowerCase() !== '.pdf') return snapshot;
  const sourceId = snapshot.source_id as string;
  const revision = snapshot.revision as string;
  const found = new Map<number, Doc>();
  for (const row of r.db.all<{ page: number }>('SELECT page FROM page_readings WHERE source_id = ? AND revision = ? ORDER BY doc_key', sourceId, revision))
    found.set(Number(row.page), r.reading(sourceId, revision, Number(row.page))!);
  snapshot.units = (snapshot.units as Doc[]).map((u) => overlay(u, found.get((isDoc(u.locator) ? u.locator.page : undefined) as number) ?? null));
  const count = (snapshot.units as Doc[]).filter((u) => isDoc(u.locator) && 'page' in u.locator).length;
  snapshot.readings = summary(r, sourceId, revision, count, new Map([...found].map(([p, reading]) => [p, ((reading.problems as unknown[]) ?? []).length > 0])));
  if (count && (snapshot.readings as Doc).read === count) snapshot.verification = 'verified';
  return snapshot;
}

/** Registered sources with how much of their current revision is read: `pages`, `pages_read` and `problem_pages`. */
export function annotate(r: Records, sources: Doc[]): Doc[] {
  for (const source of sources) {
    if (!source.revision) continue;
    const row = r.db.get<{ path: string; pages: number; pages_read: number; problem_pages: number }>(
      'SELECT path, pages, pages_read, problem_pages FROM source_revisions WHERE source_id = ? AND revision = ?',
      source.id as string,
      source.revision as string,
    );
    if (!row || extname(row.path).toLowerCase() !== '.pdf') continue;
    source.pages = Number(row.pages);
    source.pages_read = Number(row.pages_read);
    source.problem_pages = Number(row.problem_pages);
    if (source.pages && source.pages_read === source.pages) source.verification = 'verified';
  }
  return sources;
}

/** A figure by id: where it is (source, revision, page and box) and its label, caption and description. */
export function figure(ctx: OpContext, request: Doc): Doc {
  const id = request.id;
  const row = typeof id === 'string' ? ctx.records.db.get<Record<string, never>>('SELECT * FROM figures WHERE id = ?', id) : null;
  if (!row) throw new OperationError('unknown_figure', `Unknown figure: ${typeof id === 'string' ? id : String(id ?? 'None')}`);
  const found = readFigure(row);
  return { figure: { ...found, unit_id: `page-${found.page}` } };
}

// ---- snapshots on disk, and drawing them ----------------------------------------------------------------------------

const verified = new Map<string, boolean>();

/** Whether a snapshot's bytes still hash to its revision: hashed in chunks, once per version of the file. */
export function verifiedSnapshot(path: string, revision: string): boolean {
  const stat = statSync(path, { bigint: true });
  const key = `${path}\n${stat.size}\n${stat.mtimeNs}\n${stat.ino}`;
  let ok = verified.get(key);
  if (ok === undefined) {
    const hash = createHash('sha256');
    const fd = openSync(path, 'r');
    try {
      const buffer = new Uint8Array(1 << 20);
      for (;;) {
        const n = readSync(fd, buffer, 0, buffer.length, null);
        if (n <= 0) break;
        hash.update(buffer.subarray(0, n));
      }
    } finally {
      closeSync(fd);
    }
    ok = hash.digest('hex') === revision;
    verified.set(key, ok);
  }
  return ok;
}

/** The stored snapshot of a source revision, checked against its revision. */
export function snapshotPath(folder: string, sourceId: string, revision: string): string {
  const root = resolve(folder, 'sources');
  const path = resolve(root, sourceId, revision);
  const inside = relative(root, path);
  if (!inside || inside.startsWith('..') || isAbsolute(inside) || !isFile(path)) throw new OperationError('unavailable_source', 'Source snapshot unavailable');
  if (!verifiedSnapshot(path, revision)) throw new OperationError('unavailable_source', 'Source snapshot integrity check failed');
  return path;
}

/** PNG bytes of a page of a stored PDF, or of the `box` on it (pages.render). */
/** Width over height of page `page` of a PDF, or of `box` on it ([left, top, right, bottom], fractions of the page),
 * so a picture of it can keep its place before it has loaded; null when the file or page cannot be read. */
export function pageAspect(path: string, page: unknown, box: number[] | null = null): number | null {
  try {
    return withPdf(path, (doc) => {
      if (!isInt(page) || page < 1 || page > doc.pageCount) return null;
      const { width, height } = doc.pageSize(page);
      const [left, top, right, bottom] = box ?? [0, 0, 1, 1];
      const w = width * (right - left);
      const h = height * (bottom - top);
      return w > 0 && h > 0 ? Math.round((w / h) * 10000) / 10000 : null;
    });
  } catch {
    return null;
  }
}

export function renderPage(path: string, page: unknown, box: number[] | null = null, size = SIZE): Uint8Array {
  let doc: PdfDocument;
  try {
    doc = PdfDocument.open(path);
  } catch {
    throw new OperationError('render_failed', 'Original page rendering failed; check the original PDF link.');
  }
  try {
    if (!isInt(page) || page < 1 || page > doc.pageCount) throw new OperationError('invalid_reference', 'Invalid PDF page');
    try {
      return doc.render(page, box, size);
    } catch {
      throw new OperationError('render_failed', 'Original page rendering failed; check the original PDF link.');
    }
  } finally {
    doc.close();
  }
}

/** Python's repr of a box list, for the rendered file's name: floats as Python writes them. */
function reprBox(box: number[]): string {
  return '[' + box.map((v) => (Number.isInteger(v) ? `${v}.0` : String(v))).join(', ') + ']';
}

/** Draw pages, a box on a page, or figures by id as PNG files Codex can look at (readings.render). */
export function render(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const size = 'size' in request ? request.size : SIZE;
  if (!isInt(size) || size < MIN_SIZE || size > MAX_SIZE) throw new OperationError('invalid_request', `size must be a number of pixels from ${MIN_SIZE} to ${MAX_SIZE}`);
  let targets: [string, string, number, number[] | null, string | null, boolean][];
  if ('figures' in request) {
    const ids = request.figures;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_PAGES) throw new OperationError('invalid_request', `figures must list 1 to ${MAX_PAGES} figure ids`);
    targets = ids.map((id) => {
      const f = figure(ctx, { id }).figure as Doc;
      // The box as stored: a figure saved by Python keeps floats (0.0), which the file name repeats.
      return [f.source_id as string, f.revision as string, f.page as number, f.box as number[], f.id as string, true];
    });
  } else {
    const [sourceId, revision, count] = pdfSnapshot(r, request);
    const numbers = 'pages' in request ? request.pages : 'page' in request ? [request.page] : null;
    if (!Array.isArray(numbers) || numbers.length < 1 || numbers.length > MAX_PAGES || numbers.some((n) => !isInt(n) || n < 1 || n > count))
      throw new OperationError('invalid_request', `pages must list 1 to ${MAX_PAGES} page numbers from 1 to ${count}`);
    const box = request.box;
    if (box !== undefined && box !== null && !validBox(box))
      throw new OperationError('invalid_request', 'box must be [left, top, right, bottom], fractions of the page from its top left');
    targets = numbers.map((n) => [sourceId, revision, n as number, (box as number[] | null) ?? null, null, false]);
  }
  const folder = typeof request.out === 'string' && request.out ? pyResolve(request.out) : join(ctx.folder, RENDERS);
  mkdirSync(folder, { recursive: true });
  const snapshots = new Map<string, string>();
  const images: Doc[] = [];
  for (const [sourceId, revision, page, box, fid, stored] of targets) {
    const k = `${sourceId}:${revision}`;
    if (!snapshots.has(k)) snapshots.set(k, snapshotPath(ctx.folder, sourceId, revision));
    // The box is part of the name: a page read again keeps its figures' ids but may move their boxes. A figure's box was
    // stored as floats (Python wrote [0.1, 0.2, ...] and 0 as 0.0); a box a request sends is named as it was sent.
    const boxName = box ? 'box-' + sha256(stored ? reprBox(box) : reprRequestBox(request.box)).slice(0, 8) : 'page';
    const part = (fid ? `${fid}-` : '') + boxName;
    const path = join(folder, `${sourceId}-${revision.slice(0, 12)}-p${String(page).padStart(4, '0')}-${part}-${size}.png`);
    if (!isFile(path)) {
      const partial = join(folder, `.${basename(path)}.${process.pid}.partial`);
      writeFileSync(partial, renderPage(snapshots.get(k)!, page, box, size as number));
      renameSync(partial, path);
    }
    images.push({ source_id: sourceId, revision, page, ...(fid ? { figure: fid } : {}), path });
  }
  return { images };
}

/** repr() of the box a request sent, as Python wrote it: ints stay ints (a JSON 0 is an int, 0.5 a float). JSON numbers
 * lose that distinction in JavaScript, so a request's whole numbers are written as ints, which is what JSON clients send
 * for 0 and 1. */
function reprRequestBox(box: unknown): string {
  return '[' + (box as number[]).map((v) => String(v)).join(', ') + ']';
}

export const OPERATIONS: Operations = {
  'source.register': { run: register, pdf: true },
  'source.read': { run: read, read: true },
  'source.units': { run: units, read: true },
  'source.search': { run: search, read: true },
  'source.readings.save': { run: saveReadings },
  'source.figure': { run: figure, read: true },
  'source.render': { run: render, read: true, pdf: true },
};
