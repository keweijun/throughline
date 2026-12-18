// Key points (throughline/key_points.py, ADR 0024): what a learner should hold from each studied section, written by
// the teacher and never edited by the learner, who asks Codex to change them. The lesson's last step writes a section's
// points; an idle job writes them for sections studied before, and a short paragraph per chapter saying how its
// sections' points connect. They replace the chapter recap (ADR 0006).

import { createHash } from 'node:crypto';
import type { Doc } from '../db/record';
import { OperationError, type BriefTurn, type Records } from '../course/records';
import { now, requireText, validateConcept, type Plan } from '../course/operations';
import { pyEqual, pyLen, pyStr, pyStrip } from '../course/pystr';
import type { OpContext, Operations } from './registry';

export const POINTS = 'key_points';
export const SHEETS = 'chapter_sheets';
export const MAX_POINTS = 12; // a sanity cap per section; the teacher decides how many the section needs
export const MAX_TEXT = 1200;
export const MAX_REQUEST = 1000;
export const MAX_CONNECTION = 4000;
export const FIELDS = ['statement', 'holds_when', 'common_mistake'] as const;
export const ORIGINS = ['lesson', 'backfill', 'codex'] as const;
const REF = ['source_id', 'revision', 'unit_id'] as const;

const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const pyTruthy = (v: unknown): boolean => {
  if (!v) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
};

/** Completed lesson turns of a section's own, oldest first: mainline turns that no chapter owns (a chapter recap). */
export function lessonTurns(r: Records, conceptId?: string): BriefTurn[] {
  return r
    .briefTurns()
    .filter((t) => t.channel === 'mainline' && t.status === 'completed' && !t.chapter_id && (conceptId === undefined || t.concept_id === conceptId))
    .sort((a, b) => a.started_at - b.started_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function pointText(value: unknown, field: string, limit = MAX_TEXT, required = false): string | null {
  if ((value === null || value === undefined) && !required) return null;
  if (typeof value !== 'string' || !pyStrip(value) || pyLen(pyStrip(value)) > limit)
    throw new OperationError('invalid_key_points', `${field} must be nonempty text of at most ${limit} characters`);
  return pyStrip(value);
}

/** The source locations a section links to (its links, exercises and notations), which its points may cite. */
export function sectionRefs(plan: Plan, conceptId: string): Doc[] {
  const concept = plan.concepts.find((c) => c.id === conceptId) ?? {};
  const found: Doc[] = [];
  for (const field of ['links', 'exercises', 'notations']) {
    const refs = (concept[field] as Doc[] | undefined) ?? [];
    for (const ref of refs) {
      const exact: Doc = { source_id: ref.source_id, revision: ref.revision, unit_id: ref.unit_id };
      if (!found.some((f) => pyEqual(f, exact))) found.push(exact);
    }
  }
  return found;
}

/** Validated points: each {statement, holds_when?, common_mistake?, turn_id?, source_refs?}. A turn_id names the
 * section's lesson turn that taught the point; source_refs are locations the section links to. */
function validatePoints(r: Records, plan: Plan, conceptId: string, values: unknown): Doc[] {
  if (!Array.isArray(values) || values.length < 1 || values.length > MAX_POINTS)
    throw new OperationError('invalid_key_points', `A section has 1 to ${MAX_POINTS} key points`);
  const taught = new Set(lessonTurns(r, conceptId).map((t) => t.id));
  const linked = sectionRefs(plan, conceptId);
  const cleaned: Doc[] = [];
  for (const value of values) {
    if (!isDoc(value)) throw new OperationError('invalid_key_points', 'Each key point is {statement, holds_when, common_mistake, turn_id, source_refs}');
    const point: Doc = { statement: pointText(value.statement, 'statement', MAX_TEXT, true) };
    for (const field of FIELDS.slice(1)) {
      const raw = pyTruthy(value[field]) ? value[field] : null;
      const text = pointText(raw, field);
      if (text) point[field] = text;
    }
    if (value.turn_id !== undefined && value.turn_id !== null) {
      if (typeof value.turn_id !== 'string' || !taught.has(value.turn_id))
        throw new OperationError('invalid_key_points', `turn_id ${pyStr(value.turn_id)} is not a lesson of this section`);
      point.turn_id = value.turn_id;
    }
    const refs = pyTruthy(value.source_refs) ? value.source_refs : [];
    if (!Array.isArray(refs)) throw new OperationError('invalid_key_points', 'source_refs is a list of {source_id, revision, unit_id}');
    const keptRefs: Doc[] = [];
    for (const ref of refs) {
      const exact = isDoc(ref) ? { source_id: ref.source_id ?? null, revision: ref.revision ?? null, unit_id: ref.unit_id ?? null } : null;
      if (!exact || !linked.some((l) => pyEqual(l, exact)))
        throw new OperationError('invalid_key_points', 'A key point cites only source locations its section links to');
      if (!keptRefs.some((k) => pyEqual(k, exact))) keptRefs.push(exact);
    }
    point.source_refs = keptRefs;
    cleaned.push(point);
  }
  if (new Set(cleaned.map((p) => p.statement)).size < cleaned.length) throw new OperationError('invalid_key_points', 'Key points repeat a statement');
  return cleaned;
}

function studied(r: Records, plan: Plan, conceptId: string): void {
  validateConcept(plan, conceptId);
  if (!lessonTurns(r, conceptId).length) throw new OperationError('not_studied', 'Key points are written for a section with a completed lesson');
}

function keyPointsOf(r: Records, conceptId: string): Doc | null {
  return (r.all(POINTS).get(conceptId) as Doc | undefined) ?? null;
}

function sheetOf(r: Records, chapterId: string): Doc | null {
  return (r.all(SHEETS).get(chapterId) as Doc | undefined) ?? null;
}

/** The teacher's points for a section, from the turn that wrote them: a lesson's last step or single reply (`lesson`),
 * or the idle job for a section studied before key points existed (`backfill`). */
function save({ records: r, plan }: OpContext, request: Doc): Doc {
  const conceptId = requireText(request, 'concept_id');
  studied(r, plan, conceptId);
  const turnId = requireText(request, 'turn_id');
  const origin = request.origin;
  if (origin !== 'lesson' && origin !== 'backfill') throw new OperationError('invalid_request', 'origin is lesson or backfill');
  const old = keyPointsOf(r, conceptId) ?? {};
  if (old.turn_id === turnId) return { key_points: old, changed: false };
  const value: Doc = {
    concept_id: conceptId,
    points: validatePoints(r, plan, conceptId, request.points),
    origin,
    turn_id: turnId,
    written_at: now(),
    requests: 'requests' in old ? old.requests : [],
  };
  return { key_points: r.put(POINTS, conceptId, value), changed: true };
}

/** Codex changes a section's points because the learner asked. */
function revise({ records: r, plan }: OpContext, request: Doc): Doc {
  const conceptId = requireText(request, 'concept_id');
  studied(r, plan, conceptId);
  const asked = pointText(request.request, 'request', MAX_REQUEST, true);
  const old = keyPointsOf(r, conceptId) ?? {};
  const existingRequests = Array.isArray(old.requests) ? (old.requests as Doc[]) : [];
  const value: Doc = {
    concept_id: conceptId,
    points: validatePoints(r, plan, conceptId, request.points),
    origin: 'codex',
    written_at: now(),
    requests: [...existingRequests, { text: asked, at: now() }],
  };
  return { key_points: r.put(POINTS, conceptId, value) };
}

/** When each of a chapter's sections got its current points: a chapter sheet written from other points is stale. */
export function basis(r: Records, chapter: Doc): Doc {
  const all = r.all(POINTS);
  const out: Doc = {};
  for (const cid of chapter.concept_ids as string[]) {
    const value = all.get(cid) as Doc | undefined;
    if (value) out[cid] = value.written_at;
  }
  return out;
}

/** Python's `hashlib.sha1(json.dumps(value, sort_keys=True).encode()).hexdigest()[:16]` for flat `{id: number}` basis maps. */
export function basisKey(value: Doc): string {
  const sorted = Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  // Python json.dumps default separators are ', ' and ': '
  const json = '{' + Object.entries(sorted).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ') + '}';
  return createHash('sha1').update(json).digest('hex').slice(0, 16);
}

/** The paragraph on how a chapter's sections connect, written from the points listed in `basis`. */
function saveSheet({ records: r, plan }: OpContext, request: Doc): Doc {
  const chapterId = requireText(request, 'chapter_id');
  const chapter = plan.chapters.find((c) => c.id === chapterId);
  if (!chapter) throw new OperationError('unknown_chapter', chapterId);
  const written = request.basis;
  const members = new Set(chapter.concept_ids as string[]);
  if (!isDoc(written) || Object.keys(written).length < 2 || Object.keys(written).some((cid) => !members.has(cid)))
    throw new OperationError('invalid_request', "basis names two or more of the chapter's sections");
  const value: Doc = {
    chapter_id: chapterId,
    connection: pointText(request.connection, 'connection', MAX_CONNECTION, true),
    basis: written,
    turn_id: requireText(request, 'turn_id'),
    written_at: now(),
  };
  return { sheet: r.put(SHEETS, chapterId, value) };
}

/** Every section's key points and every chapter sheet, or one section's points (`concept_id`). */
function view({ records: r, plan }: OpContext, request: Doc): Doc {
  if (pyTruthy(request.concept_id)) {
    const conceptId = requireText(request, 'concept_id');
    validateConcept(plan, conceptId);
    return { key_points: keyPointsOf(r, conceptId) };
  }
  const chapters = new Map(plan.chapters.map((c) => [c.id as string, c]));
  const sheets = r
    .list<Doc>(SHEETS)
    .filter((s) => chapters.has(s.chapter_id as string))
    .map((s) => ({ ...s, current: pyEqual(s.basis, basis(r, chapters.get(s.chapter_id as string)!)) }));
  return { key_points: r.list<Doc>(POINTS), chapter_sheets: sheets };
}

/** Whether a section's points sum up a lesson a New lesson replaced (ADR 0023), whose own last step wrote none. */
function isStale(r: Records, conceptId: string, value: Doc): boolean {
  const lessons = r.lessons(conceptId);
  if (!lessons.some((l) => pyTruthy(l.replaced_by))) return false;
  let current: Doc | null = null;
  let maxCreated = -Infinity;
  for (const l of lessons) {
    if (pyTruthy(l.replaced_by)) continue;
    const created = (l.created_at as number | undefined) ?? 0;
    if (current === null || created > maxCreated) {
      current = l;
      maxCreated = created;
    }
  }
  if (!current) return false;
  const steps = (current.steps as Doc[] | undefined) ?? [];
  return steps.every((s) => pyTruthy(s.turn_id)) && ((current.created_at as number | undefined) ?? 0) > ((value.written_at as number | undefined) ?? 0);
}

/** What the idle job could write: studied sections without points, or whose points sum up a replaced lesson, in route
 * order, and chapters whose paragraph is missing or stale, with two or more sections that have points. */
function pending({ records: r, plan }: OpContext, request: Doc): Doc {
  const exclude = new Set((pyTruthy(request.exclude) ? (request.exclude as unknown[]) : []) as string[]);
  const taught = new Set(lessonTurns(r).map((t) => t.concept_id));
  const allPoints = r.all(POINTS);
  const sections = plan.route.filter((cid) => {
    if (!taught.has(cid) || exclude.has(cid)) return false;
    const value = allPoints.get(cid) as Doc | undefined;
    return !value || isStale(r, cid, value);
  });
  const chapters: Doc[] = [];
  for (const chapter of plan.chapters) {
    const written = basis(r, chapter);
    const sheet = sheetOf(r, chapter.id as string);
    if (Object.keys(written).length >= 2 && (!sheet || !pyEqual(sheet.basis, written))) chapters.push({ chapter_id: chapter.id, basis: written });
  }
  return { sections, chapters };
}

export const OPERATIONS: Operations = {
  'key_points.save': { run: save },
  'key_points.revise': { run: revise },
  'key_points.save_sheet': { run: saveSheet },
  'key_points.view': { read: true, run: view },
  'key_points.pending': { read: true, run: pending },
};
