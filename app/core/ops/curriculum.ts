// The course plan (throughline/curriculum.py): saving and validating sections, the route, chapters and the coverage
// ledger, and the views over them. Teaching judgments stay with the teacher; this checks only what can be audited.
//
// The plan is stored whole through the converter's mapping (`Records.put('curriculum', 'model', ...)`), which writes
// sections, chapters, coverage and their child rows and deletes the rows a new plan no longer has. Results, error codes
// and key order are the Python app's.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import type { Plan } from '../course/operations';
import { pyStrip } from '../course/pystr';
import { getSource, getRevision, listSources, sourceUnit } from './sources';
import { get, isDoc, pyEq, pyIn, pyStr, truthy } from './python';
import type { OpContext, Operations } from './registry';

const clone = <T>(value: T): T => structuredClone(value);
const REF_KEYS = ['source_id', 'revision', 'unit_id'] as const;

// ---- reading the plan -------------------------------------------------------------------------------------------------

/** The stored plan as the old store returned it (`store.get('curriculum', 'model')`): a fresh copy, or null. */
function storedModel(r: Records): Doc | null {
  const found = r.all('curriculum').get('model');
  return found === undefined ? null : (found as Doc);
}

/** curriculum.view: the stored plan with `chapters` first (empty for a plan saved without them). */
export function view(r: Records): Doc {
  return { chapters: [], ...(storedModel(r) ?? { concepts: [], route: [], coverage: [] }) };
}

/** A route saved without chapters is one chapter titled after the course (ADR 0006). */
function wholeCourseChapter(r: Records, route: unknown[]): Doc {
  const metadata = r.setting<Doc>('metadata');
  const title = isDoc(metadata) ? metadata.title : undefined;
  return { id: 'course', title: truthy(title) ? title : 'Course', concept_ids: [...route] };
}

export function isStale(r: Records, ref: Doc): boolean {
  return stale(getSource(r, ref.source_id) ?? {}, ref);
}

function stale(source: Doc, ref: Doc): boolean {
  return !pyEq(source.revision, ref.revision) || source.status === 'failed';
}

/** The key of a coverage entry: its unit at its revision. */
export function entryKey(entry: Doc): string {
  return JSON.stringify(REF_KEYS.map((k) => get(entry, k, null) ?? null));
}

export function chapterOf(model: Doc, conceptId: unknown): Doc | null {
  const chapters = model.chapters as Doc[];
  const index = chapters.findIndex((c) => pyIn(c.concept_ids as unknown[], conceptId));
  return index < 0 ? null : { ...clone(chapters[index]), index, total: chapters.length };
}

// ---- saving -----------------------------------------------------------------------------------------------------------

function save(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const model: Doc = {};
  for (const key of ['concepts', 'route', 'coverage']) model[key] = get(request, key, []);
  // Omitting chapters keeps the current grouping; new concepts must then be placed through chapters.
  model.chapters = 'chapters' in request ? request.chapters : view(r).chapters;
  const route = model.route;
  if (
    Array.isArray(route) &&
    route.length &&
    (!truthy(model.chapters) || (!('chapters' in request) && pyEq((model.chapters as Doc[]).map((c) => c.id), ['course'])))
  ) {
    // Without its own chapters, the whole route stays one chapter however the route changes.
    model.chapters = [wholeCourseChapter(r, route)];
  }
  return storeModel(r, model, request.confirm_reorder === true);
}

const OVERVIEW_TEXT = ['core_problem', 'prior', 'next', 'target_ability'];

/** The section's core question, objective and overview are optional, but the app renders them as text. */
function validateFraming(concept: Doc): void {
  for (const field of ['core_question', 'objective'])
    if (field in concept && typeof concept[field] !== 'string') throw new OperationError('invalid_request', field + ' must be a string');
  const overview = get(concept, 'overview');
  if (overview === null || overview === undefined) return;
  if (!isDoc(overview)) throw new OperationError('invalid_request', 'overview must be an object');
  if (OVERVIEW_TEXT.some((field) => field in overview && typeof overview[field] !== 'string'))
    throw new OperationError('invalid_request', 'overview ' + OVERVIEW_TEXT.join('/') + ' must be strings');
  if ('steps' in overview && (!Array.isArray(overview.steps) || overview.steps.some((s) => typeof s !== 'string')))
    throw new OperationError('invalid_request', 'overview steps must be an array of strings');
}

/** Placement fields of an exercise part (ADR 0012). An exercise a save sends names the concepts it requires; one stored
 * before the rule, in a concept the save does not send, may lack them. */
function validateExercise(exercise: Doc, sent: boolean): void {
  const required = get(exercise, 'required_concepts', []);
  if (!Array.isArray(required) || required.some((cid) => typeof cid !== 'string') || (sent && !required.length))
    throw new OperationError('invalid_request', 'Exercise required_concepts must be a nonempty array of concept IDs');
  if ('part_of' in exercise && typeof exercise.part_of !== 'string') throw new OperationError('invalid_request', 'Exercise part_of must be a string');
  const others = get(exercise, 'other_parts', []);
  if (!Array.isArray(others) || others.some((p) => !isDoc(p) || typeof p.question !== 'string' || typeof get(p, 'concept_id', '') !== 'string'))
    throw new OperationError('invalid_request', 'Exercise other_parts must be objects with a question and optional concept_id');
}

/** Exercises mapped before a concept they require, or requiring one the route does not have. */
export function placementViolations(model: Doc): Doc[] {
  const route = model.route as string[];
  const position = new Map(route.map((cid, i) => [cid, i]));
  const concepts = new Map((model.concepts as Doc[]).map((c) => [c.id, c]));
  const violations: Doc[] = [];
  for (const cid of route) {
    for (const exercise of get(concepts.get(cid)!, 'exercises', []) as Doc[]) {
      const required = get(exercise, 'required_concepts', []);
      if (!Array.isArray(required)) continue;
      const later = required.filter((x) => position.has(x) && position.get(x)! > position.get(cid)!);
      const unknown = required.filter((x) => !position.has(x));
      if (later.length || unknown.length) {
        const chapter = chapterOf(model, cid);
        let moveTo: string | null = null;
        for (const x of later) if (moveTo === null || position.get(x)! > position.get(moveTo)!) moveTo = x;
        violations.push({
          concept_id: cid,
          chapter_id: chapter && chapter.id,
          question: get(exercise, 'question', ''),
          ...Object.fromEntries(REF_KEYS.map((k) => [k, get(exercise, k, null)])),
          later_concepts: later,
          unknown_concepts: unknown,
          move_to: moveTo,
        });
      }
    }
  }
  return violations;
}

const placementKey = (v: Doc) =>
  ['concept_id', 'question', 'source_id', 'revision', 'unit_id', 'later_concepts', 'unknown_concepts'].map((k) => pyStr(v[k])).join('\u0000');

function describe(v: Doc): string {
  const where = `Exercise "${pyStr(v.question)}" (${pyStr(v.source_id)} / ${pyStr(v.unit_id)}) in section "${pyStr(v.concept_id)}"`;
  const problems = [
    ...(v.later_concepts as unknown[]).map((cid) => `requires "${pyStr(cid)}", which comes later in the route`),
    ...(v.unknown_concepts as unknown[]).map((cid) => `requires "${pyStr(cid)}", which is not in the route`),
  ];
  const advice = v.move_to ? `map it to "${pyStr(v.move_to)}" or later` : 'map it in the chapter that teaches what it needs';
  return where + ' ' + problems.join(' and ') + '; ' + advice;
}

/** Reject violations in the concepts a save sends, and any it creates elsewhere (a reorder or a moved concept);
 * violations stored earlier in concepts the save does not send stay, and `curriculum.check` reports them. */
function checkPlacement(model: Doc, previous: Doc, written: Set<unknown>): void {
  const existing = new Set(placementViolations(previous).map(placementKey));
  const rejected = placementViolations(model).filter((v) => written.has(v.concept_id) || !existing.has(placementKey(v)));
  if (rejected.length)
    throw new OperationError(
      'exercise_placement',
      rejected.map(describe).join('; ') + '. Map each exercise part to the latest section it requires (split homework by part).',
    );
}

/** Read-only report of exercise placement in the stored course (ADR 0012). */
function check(ctx: OpContext): Doc {
  const model = view(ctx.records);
  const exercises = (model.concepts as Doc[]).flatMap((c) => get(c, 'exercises', []) as Doc[]);
  return {
    violations: placementViolations(model),
    exercises: exercises.length,
    without_required_concepts: exercises.filter((e) => !truthy(get(e, 'required_concepts'))).length,
  };
}

/** Validate and store the merged model; `written` lists the concepts the request sent (null: all of them). */
function storeModel(r: Records, model: Doc, confirmReorder: boolean, written: Set<unknown> | null = null): Doc {
  if (Object.values(model).some((v) => !Array.isArray(v))) throw new OperationError('invalid_request', 'concepts, route, coverage and chapters must be arrays');
  const concepts = new Map<string, Doc>();
  for (const concept of model.concepts as unknown[]) {
    if (!isDoc(concept) || typeof concept.id !== 'string' || !concept.id || typeof concept.title !== 'string')
      throw new OperationError('invalid_request', 'Concept requires nonempty id and title');
    if (concepts.has(concept.id)) throw new OperationError('invalid_request', 'Duplicate concept id');
    for (const field of ['prerequisites', 'links', 'notations', 'exercises'])
      if (!Array.isArray(get(concept, field, []))) throw new OperationError('invalid_request', field + ' must be an array');
    if ((get(concept, 'prerequisites', []) as unknown[]).some((cid) => typeof cid !== 'string'))
      throw new OperationError('invalid_reference', 'Prerequisite IDs must be strings');
    validateFraming(concept);
    concepts.set(concept.id, concept);
    for (const field of ['links', 'notations', 'exercises']) for (const ref of get(concept, field, []) as unknown[]) sourceUnit(r, ref);
    for (const exercise of get(concept, 'exercises', []) as Doc[]) validateExercise(exercise, written === null || written.has(concept.id));
  }
  const prerequisites = (cid: string) => get(concepts.get(cid)!, 'prerequisites', []) as string[];
  for (const cid of concepts.keys()) if (prerequisites(cid).some((p) => !concepts.has(p))) throw new OperationError('invalid_reference', 'Unknown prerequisite');
  const visiting = new Set<string>();
  const done = new Set<string>();
  const visit = (cid: string) => {
    if (visiting.has(cid)) throw new OperationError('prerequisite_cycle', cid);
    if (done.has(cid)) return;
    visiting.add(cid);
    for (const prerequisite of prerequisites(cid)) visit(prerequisite);
    visiting.delete(cid);
    done.add(cid);
  };
  for (const cid of concepts.keys()) visit(cid);
  const route = model.route as unknown[];
  const routeSet = new Set(route);
  if (route.some((cid) => typeof cid !== 'string') || routeSet.size !== route.length || routeSet.size !== concepts.size || [...concepts.keys()].some((c) => !routeSet.has(c)))
    throw new OperationError('invalid_route', 'Route must contain every concept exactly once');
  for (const cid of route as string[])
    if (prerequisites(cid).some((p) => route.indexOf(p) >= route.indexOf(cid))) throw new OperationError('invalid_route', 'Prerequisites must precede their dependents');
  const previous = view(r);
  // A mapping saved against a revision since replaced stays as it was, for coverage to report as needing review, or
  // loses concepts a chapter now maps at the new revision; only a mapping a save adds or changes must name the revision
  // Codex can read now.
  const stored = new Map((previous.coverage as Doc[]).map((e) => [entryKey(e), clone(e)]));
  const kept = (entry: Doc) => {
    const before = stored.get(entryKey(entry));
    if (before === undefined) return false;
    const beforeIds = get(before, 'concept_ids', []) as unknown[];
    return pyEq({ ...entry, concept_ids: beforeIds }, before) && (get(entry, 'concept_ids', []) as unknown[]).every((c) => pyIn(beforeIds, c));
  };
  const seen = new Set<string>();
  for (const entry of model.coverage as Doc[]) {
    sourceUnit(r, entry);
    const key = entryKey(entry);
    if (seen.has(key)) throw new OperationError('invalid_coverage', 'Duplicate unit mapping');
    seen.add(key);
    const ids = get(entry, 'concept_ids', []);
    if (!Array.isArray(ids) || ids.some((cid) => typeof cid !== 'string')) throw new OperationError('invalid_coverage', 'concept_ids must be an array of strings');
    const disposition = get(entry, 'disposition');
    if (disposition !== 'mapped' && disposition !== 'deferred' && disposition !== 'needs_review') throw new OperationError('invalid_coverage', 'Unknown disposition');
    if (disposition === 'mapped' && !truthy(get(entry, 'concept_ids'))) throw new OperationError('invalid_coverage', 'Mapped units require concept_ids');
    if (disposition !== 'mapped' && !pyStrip(pyStr(get(entry, 'reason', '')))) throw new OperationError('invalid_coverage', 'Deferred/review units require a reason');
    const verification = get(entry, 'verification', 'pending');
    if (verification !== 'pending' && verification !== 'verified') throw new OperationError('invalid_coverage', 'Unknown verification');
    if (get(entry, 'verification') === 'verified' && !pyStrip(pyStr(get(entry, 'verification_note', ''))))
      throw new OperationError('invalid_coverage', 'Verification requires a review note');
    if ((ids as string[]).some((cid) => !concepts.has(cid))) throw new OperationError('invalid_reference', 'Unknown coverage concept');
    if (disposition === 'mapped') {
      if (isStale(r, entry)) {
        if (!kept(entry)) throw new OperationError('invalid_coverage', 'Mapped coverage must reference a currently readable revision');
        continue; // kept for review as it was, though its concepts may since link the new revision
      }
      for (const cid of entry.concept_ids as string[]) {
        const links = get(concepts.get(cid)!, 'links', []) as Doc[];
        if (!links.some((ref) => REF_KEYS.every((k) => pyEq(get(ref, k, null), entry[k])))) throw new OperationError('invalid_coverage', 'Mapped concept must link the same source unit');
      }
    }
  }
  const chapters = (model.chapters as unknown[]).map(validateChapter);
  model.chapters = chapters;
  if (new Set(chapters.map((c) => c.id)).size !== chapters.length) throw new OperationError('invalid_chapters', 'Duplicate chapter id');
  if (chapters.length && !pyEq(chapters.flatMap((c) => c.concept_ids as unknown[]), route))
    throw new OperationError('invalid_chapters', 'Chapters must list every route concept exactly once, in route order');
  const previousRoute = previous.route as string[];
  const previousIds = new Set(previousRoute);
  if ([...previousIds].some((cid) => !concepts.has(cid))) throw new OperationError('invalid_route', 'Preserve stable concept IDs; defer content instead of deleting it');
  checkPlacement(model, previous, written ?? new Set(concepts.keys()));
  const previousChapters = (previous.chapters as Doc[]).map((c) => c.id);
  const chapterIds = new Set(chapters.map((c) => c.id));
  const reordered =
    !pyEq(
      (route as string[]).filter((cid) => previousIds.has(cid)),
      previousRoute,
    ) ||
    !pyEq(
      chapters.map((c) => c.id).filter((id) => previousChapters.includes(id)),
      previousChapters.filter((id) => chapterIds.has(id)),
    );
  if (reordered && !confirmReorder)
    throw new OperationError('confirmation_required', 'Changing the relative order of existing concepts or chapters requires user confirmation');
  r.put('curriculum', 'model', model);
  return model;
}

function validateChapter(chapter: unknown): Doc {
  if (!isDoc(chapter) || typeof chapter.id !== 'string' || !chapter.id || typeof chapter.title !== 'string' || !pyStrip(chapter.title))
    throw new OperationError('invalid_chapters', 'Chapter requires nonempty id and title');
  if (typeof get(chapter, 'summary', '') !== 'string') throw new OperationError('invalid_chapters', 'Chapter summary must be a string');
  const ids = get(chapter, 'concept_ids', []);
  if (!Array.isArray(ids) || ids.some((cid) => typeof cid !== 'string')) throw new OperationError('invalid_chapters', 'Chapter concept_ids must be an array of strings');
  return { id: chapter.id, title: chapter.title, ...(truthy(chapter.summary) ? { summary: chapter.summary } : {}), concept_ids: ids };
}

/** Set the ordered chapters; existing chapters keep their concepts unless concept_ids reassigns existing concepts. */
function outline(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const previous = view(r);
  if (!Array.isArray(request.chapters) || !request.chapters.length) throw new OperationError('invalid_chapters', 'Outline requires a nonempty chapters array');
  const current = new Map((previous.chapters as Doc[]).map((c) => [c.id, c]));
  const chapters: Doc[] = [];
  for (const chapter of request.chapters as unknown[]) {
    if (!isDoc(chapter)) throw new OperationError('invalid_chapters', 'Chapter must be an object');
    const id = get(chapter, 'id', null);
    const kept = (typeof id === 'string' ? current.get(id) : undefined) ?? {};
    chapters.push({ ...kept, ...chapter, concept_ids: get(chapter, 'concept_ids', get(kept, 'concept_ids', [])) });
  }
  const placed = new Set(chapters.filter((c) => Array.isArray(c.concept_ids)).flatMap((c) => c.concept_ids as unknown[]));
  if ((previous.route as unknown[]).some((cid) => !placed.has(cid)))
    throw new OperationError('invalid_chapters', 'Every existing concept needs a chapter; assign them with concept_ids');
  const route = chapters.every((c) => Array.isArray(c.concept_ids)) ? chapters.flatMap((c) => c.concept_ids as unknown[]) : [];
  return storeModel(r, { ...previous, route, chapters }, request.confirm_reorder === true, new Set());
}

/** Replace one chapter's concepts, in teaching order, and upsert the coverage entries it sends. */
export function chapterSave(r: Records, request: Doc): Doc {
  const previous = view(r);
  const chapterId = get(request, 'chapter_id', null);
  if (!(previous.chapters as Doc[]).some((c) => pyEq(c.id, chapterId))) throw new OperationError('unknown_chapter', 'Add the chapter with curriculum.outline first');
  const concepts = get(request, 'concepts', null);
  const coverage = get(request, 'coverage', []);
  if (!Array.isArray(concepts) || !Array.isArray(coverage) || [...concepts, ...coverage].some((c) => !isDoc(c)))
    throw new OperationError('invalid_request', 'concepts and coverage must be arrays of objects');
  const ids = (concepts as Doc[]).map((c) => get(c, 'id', null));
  const idSet = new Set(ids);
  const chapters = (previous.chapters as Doc[]).map((chapter) => {
    if (pyEq(chapter.id, chapterId))
      return { ...chapter, ...Object.fromEntries(['title', 'summary'].filter((k) => k in request).map((k) => [k, request[k]])), concept_ids: ids };
    // Listing a concept from another chapter moves it here.
    return { ...chapter, concept_ids: (chapter.concept_ids as unknown[]).filter((cid) => !pyIn(ids, cid)) };
  });
  // This chapter's mappings of a unit at a revision since replaced give way to its mappings of that unit now.
  const isKey = (v: unknown) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';
  const unitKey = (e: Doc) => JSON.stringify([get(e, 'source_id', null), get(e, 'unit_id', null)]);
  const remapped = new Map<string, unknown>();
  for (const e of coverage as Doc[]) if (REF_KEYS.every((k) => isKey(get(e, k))) && !isStale(r, e)) remapped.set(unitKey(e), get(e, 'revision', null));
  const merged = new Map<string, Doc>();
  for (let entry of previous.coverage as Doc[]) {
    const current = remapped.has(unitKey(entry)) ? remapped.get(unitKey(entry)) : entry.revision;
    if (!pyEq(current, entry.revision) && isStale(r, entry)) {
      const others = (get(entry, 'concept_ids', []) as unknown[]).filter((cid) => !pyIn(ids, cid));
      if (!others.length) continue;
      entry = { ...entry, concept_ids: others };
    }
    merged.set(entryKey(entry), entry);
  }
  for (const entry of coverage as Doc[]) {
    const key = entryKey(entry);
    merged.set(key, mergeEntry(merged.get(key), entry, idSet));
  }
  const model: Doc = {
    concepts: [...(previous.concepts as Doc[]).filter((c) => !pyIn(ids, c.id)), ...concepts],
    route: chapters.flatMap((c) => c.concept_ids as unknown[]),
    coverage: [...merged.values()],
    chapters,
  };
  return storeModel(r, model, request.confirm_reorder === true, idSet);
}

/** A source unit can serve several chapters: keep the other chapters' concepts on it, mapped if any chapter maps it. */
function mergeEntry(existing: Doc | undefined, entry: Doc, chapterIds: Set<unknown>): Doc {
  const others = (get(existing ?? {}, 'concept_ids', []) as unknown[]).filter((cid) => !chapterIds.has(cid));
  if (!others.length) return entry;
  const merged: Doc = { ...entry, disposition: 'mapped', concept_ids: [...others, ...(get(entry, 'concept_ids', []) as unknown[]).filter((cid) => !pyIn(others, cid))] };
  delete merged.reason;
  const bothVerified = get(existing!, 'verification') === 'verified' && get(entry, 'verification') === 'verified';
  merged.verification = bothVerified ? 'verified' : 'pending';
  if (bothVerified) merged.verification_note = (get(existing!, 'verification_note', '') as string) + '\n' + (get(entry, 'verification_note', '') as string);
  else delete merged.verification_note;
  return merged;
}

function chapterView(ctx: OpContext, request: Doc): Doc {
  const model = view(ctx.records);
  const chapters = model.chapters as Doc[];
  const index = chapters.findIndex((c) => pyEq(c.id, get(request, 'chapter_id', null)));
  if (index < 0) throw new OperationError('unknown_chapter', pyStr(get(request, 'chapter_id', null)));
  const chapter = chapters[index];
  const ids = new Set(chapter.concept_ids as unknown[]);
  const linked = new Set((model.concepts as Doc[]).filter((c) => ids.has(c.id)).flatMap((c) => (get(c, 'links', []) as Doc[]).map(entryKey)));
  return {
    chapter,
    index,
    chapters: chapters.map((c) => ({ id: c.id, title: c.title })),
    concepts: (chapter.concept_ids as unknown[]).flatMap((cid) => (model.concepts as Doc[]).filter((c) => pyEq(c.id, cid))),
    coverage: (model.coverage as Doc[]).filter((e) => (get(e, 'concept_ids', []) as unknown[]).some((cid) => ids.has(cid)) || linked.has(entryKey(e))),
  };
}

/** {source_id\nrevision: {page: has problems}} for every reading in the course (readings.read_pages). */
function readPages(r: Records): Map<string, Map<number, boolean>> {
  const found = new Map<string, Map<number, boolean>>();
  for (const row of r.db.all<{ source_id: string; revision: string; page: number; problems: string | null }>(
    'SELECT source_id, revision, page, problems FROM page_readings ORDER BY doc_key',
  )) {
    const key = `${row.source_id}\n${row.revision}`;
    const pages = found.get(key) ?? new Map<number, boolean>();
    pages.set(Number(row.page), !!row.problems && (JSON.parse(row.problems) as unknown[]).length > 0);
    found.set(key, pages);
  }
  return found;
}

function coverage(ctx: OpContext): Doc {
  const r = ctx.records;
  const model = view(r);
  const units: Doc[] = [];
  // The first mapping of each unit and revision, and of each unit at any revision, as the scans they replace found them.
  const mappings = new Map<string, Doc>();
  const byUnit = new Map<string, Doc[]>();
  const unitKey = (sourceId: unknown, unitId: unknown) => JSON.stringify([sourceId ?? null, unitId ?? null]);
  for (const item of model.coverage as Doc[]) {
    if (!mappings.has(entryKey(item))) mappings.set(entryKey(item), item);
    const key = unitKey(get(item, 'source_id'), get(item, 'unit_id'));
    byUnit.set(key, [...(byUnit.get(key) ?? []), item]);
  }
  const sources = listSources(r);
  const read = readPages(r);
  for (const source of sources) {
    const snapshot = getRevision(r, source.id as string, source.revision) ?? { units: [] };
    const done = read.get(`${source.id}\n${source.revision}`) ?? new Map<number, boolean>();
    for (const unit of snapshot.units as Doc[]) {
      const ref = { source_id: source.id, revision: source.revision, unit_id: unit.id };
      let mapping: Doc = mappings.get(entryKey(ref)) ?? {};
      const prior = (byUnit.get(unitKey(source.id, unit.id)) ?? []).find((item) => !pyEq(item.revision, source.revision));
      if (!truthy(mapping) && prior)
        mapping = { disposition: 'needs_review', reason: 'Source revision changed', verification: 'pending', concept_ids: get(prior, 'concept_ids', []) };
      const locator = unit.locator as Doc;
      // A page Codex has read is no longer judged by what its text extraction found (ADR 0019).
      if (source.status === 'failed' || (['failed', 'needs_review'].includes(get(unit, 'status') as string) && !done.has(get(locator, 'page') as number)))
        mapping = { ...mapping, disposition: 'needs_review', reason: 'Source extraction requires review', verification: 'pending' };
      units.push({
        ...ref,
        locator,
        disposition: get(mapping, 'disposition', 'unmapped'),
        concept_ids: get(mapping, 'concept_ids', []),
        reason: get(mapping, 'reason', ''),
        verification: get(mapping, 'verification', 'pending'),
        // A page's own verification is its reading (ADR 0019); `verification` above is the mapping's review.
        ...('page' in locator ? { read: done.has(locator.page as number) } : {}),
      });
    }
  }
  const byId = new Map(sources.map((s) => [s.id, s]));
  const staleMappings = (model.coverage as Doc[]).filter((entry) => stale(byId.get(entry.source_id) ?? {}, entry));
  return { units, stale_mappings: staleMappings, sources, semantic_completeness: 'requires_teacher_review' };
}

/** curriculum.context: a section with its chapter, prerequisites and linked source units. `plan` is the stored plan
 * (curriculum.model), shared: copy what leaves. */
export function context(r: Records, plan: Plan, request: Doc): Doc {
  const position = r.setting<Doc>('position') ?? {};
  const conceptId = get(request, 'concept_id', get(position, 'concept_id', null));
  const concepts = new Map(plan.concepts.map((c) => [c.id, c]));
  if (typeof conceptId !== 'string' || !concepts.has(conceptId)) throw new OperationError('unknown_concept', pyStr(conceptId));
  const concept = clone(concepts.get(conceptId)!);
  const index = plan.route.indexOf(conceptId);
  return {
    concept,
    chapter: chapterOf(plan, conceptId),
    position,
    prerequisites: (get(concept, 'prerequisites', []) as string[]).map((c) => clone(concepts.get(c)!)),
    next_concept_id: index + 1 < plan.route.length ? plan.route[index + 1] : null,
    sources: (get(concept, 'links', []) as Doc[]).map((ref) => ({ ...ref, ...sourceUnit(r, ref), stale: isStale(r, ref) })),
  };
}

export const OPERATIONS: Operations = {
  'curriculum.save': { run: save },
  'curriculum.view': { run: (ctx) => view(ctx.records), read: true },
  'curriculum.coverage': { run: coverage, read: true },
  'curriculum.context': { run: (ctx, request) => context(ctx.records, ctx.plan, request), read: true },
  'curriculum.outline': { run: outline },
  'curriculum.chapter.save': { run: (ctx, request) => chapterSave(ctx.records, request) },
  'curriculum.chapter.view': { run: chapterView, read: true },
  'curriculum.check': { run: check, read: true },
};
