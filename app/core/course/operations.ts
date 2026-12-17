// The course operations a stepped lesson needs, ported from the Python app: curriculum.context, session.resume,
// stream.start / events / pause / recover, lesson.begin / step / prepare / reply / answer, mainline.enter, and the
// memory parts a lesson prompt reads. Each function takes the course's Records and runs inside the caller's write
// transaction. Semantics, error codes and the JSON shapes prompts read are the Python app's; the docstrings there say why.

import { join, pyDumps, type Doc } from '../db/record';
import { readPlan } from '../convert/mappings';
import { Records, OperationError } from './records';
import { pyShuffle } from './pyrandom';

export const LANGUAGES: Record<string, string> = { en: 'English', 'zh-CN': 'Simplified Chinese' };
export const PREPARED_STEP = 'prepared_step';
export const BACKGROUND = ['preparation', 'build', 'consolidation', 'memory', 'key_points', 'chapter_sheet'];
export const LEARNER_CHANNELS = ['mainline', 'sidequestion', 'practice', 'drill'];
export const CHANNELS = [...LEARNER_CHANNELS, PREPARED_STEP, ...BACKGROUND];
export const SMALL_MODEL = ['preparation', 'consolidation', 'memory', 'chapter_sheet'];
const PREREQUISITE_FIELDS = ['id', 'title', 'core_question', 'objective', 'goal', 'overview'];
const INTERACTION_KINDS = ['check_answer', 'review_answer'];

export const now = () => Date.now() / 1000;
const clone = <T>(value: T): T => structuredClone(value);
const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);

export function requireText(request: Doc, key: string): string {
  const value = request[key];
  if (typeof value !== 'string' || !value.trim()) throw new OperationError('invalid_request', `${key} must be a nonempty string`);
  return value;
}

// ---- the plan -----------------------------------------------------------------------------------------------------

export type Plan = { chapters: Doc[]; concepts: Doc[]; route: string[]; coverage: Doc[] };

/** The course plan as curriculum.model returns it. Cached per data version by the caller (Course). */
export function readModel(r: Records): Plan {
  const head = r.setting<Doc>('~curriculum');
  if (!head) return { chapters: [], concepts: [], route: [], coverage: [] };
  const doc = readPlan(r.db, head);
  return { chapters: [], concepts: [], route: [], coverage: [], ...(doc as Partial<Plan>) } as Plan;
}

export function validateConcept(plan: Plan, conceptId: unknown): void {
  if (typeof conceptId !== 'string' || !plan.route.includes(conceptId)) throw new OperationError('unknown_concept', String(conceptId));
}

export function chapterOf(plan: Plan, conceptId: string): Doc | null {
  const index = plan.chapters.findIndex((c) => (c.concept_ids as string[]).includes(conceptId));
  return index < 0 ? null : { ...clone(plan.chapters[index]), index, total: plan.chapters.length };
}

// ---- sources ------------------------------------------------------------------------------------------------------

/** A source unit as the teacher reads it (curriculum.source_unit with readings.overlay). */
export function sourceUnit(r: Records, ref: unknown): Doc {
  if (!isDoc(ref) || ['source_id', 'revision', 'unit_id'].some((k) => typeof ref[k] !== 'string'))
    throw new OperationError('invalid_reference', 'Source reference requires source_id, revision and unit_id');
  const { source_id, revision, unit_id } = ref as { source_id: string; revision: string; unit_id: string };
  const row = r.db.get<Doc>('SELECT * FROM source_units WHERE source_id = ? AND revision = ? AND unit_id = ?', source_id, revision, unit_id);
  const isRevision = r.db.get('SELECT 1 FROM source_revisions WHERE source_id = ? AND revision = ?', source_id, revision);
  if (!row || !isRevision) throw new OperationError('invalid_reference', 'Unknown source revision or unit');
  const unit = join(row as never, [
    { field: 'id', column: 'unit_id', kind: 'text' },
    { field: 'text', kind: 'text' },
    { field: 'status', kind: 'text' },
  ]);
  const page = isDoc(unit.locator) ? unit.locator.page : undefined;
  if (typeof page === 'number' && Number.isInteger(page)) {
    const reading = readingOf(r, source_id, revision, page);
    if (reading) return clone(overlay(unit, reading));
  }
  return clone(unit);
}

function readingOf(r: Records, sourceId: string, revision: string, page: number): Doc | null {
  const row = r.db.get<{ doc_key: string }>('SELECT doc_key FROM page_readings WHERE source_id = ? AND revision = ? AND page = ?', sourceId, revision, page);
  if (!row) return null;
  return (r.all('page_readings').get(row.doc_key) as Doc | undefined) ?? null;
}

function overlay(unit: Doc, reading: Doc): Doc {
  const shown: Doc = { ...unit, text: reading.text, status: 'read', verification: 'verified', reading: true };
  const figures = reading.figures as Doc[];
  if (figures?.length) shown.figures = figures.map((f) => Object.fromEntries(['id', 'label', 'caption', 'description'].filter((k) => f[k]).map((k) => [k, f[k]])));
  const problems = reading.problems as unknown[];
  if (problems?.length) shown.problems = [...problems];
  return shown;
}

export function isStale(r: Records, ref: Doc): boolean {
  const source = r.db.get<{ revision: string | null; status: string }>('SELECT revision, status FROM sources WHERE id = ?', ref.source_id as string);
  return (source?.revision ?? undefined) !== ref.revision || source?.status === 'failed';
}

// ---- curriculum.context ---------------------------------------------------------------------------------------------

export function context(r: Records, plan: Plan, conceptId?: string): Doc {
  const position = r.setting<Doc>('position') ?? {};
  const id = conceptId ?? (position.concept_id as string | undefined);
  const concepts = new Map(plan.concepts.map((c) => [c.id as string, c]));
  if (!id || !concepts.has(id)) throw new OperationError('unknown_concept', String(id));
  const concept = clone(concepts.get(id)!);
  const index = plan.route.indexOf(id);
  return {
    concept,
    chapter: chapterOf(plan, id),
    position,
    prerequisites: ((concept.prerequisites as string[] | undefined) ?? []).map((c) => clone(concepts.get(c)!)),
    next_concept_id: index + 1 < plan.route.length ? plan.route[index + 1] : null,
    sources: ((concept.links as Doc[] | undefined) ?? []).map((ref) => ({ ...ref, ...sourceUnit(r, ref), stale: isStale(r, ref) })),
  };
}

// ---- session.resume -----------------------------------------------------------------------------------------------

function due(r: Records): Doc[] {
  const position = r.setting<Doc>('position') ?? {};
  return r.list<Doc>('deferred_explanations').filter((i) => i.status === 'pending' && i.target_concept_id === position.concept_id);
}

function appQuestions(r: Records): Doc[] {
  const open: Doc[] = [];
  for (const branch of r.list<Doc>('web_branches')) {
    if (branch.from_sender) continue;
    if (['unanswered', 'suggested'].includes(branch.status as string) || (branch.choice === 'accept' && !branch.returned)) {
      const selection = (branch.selection as string) || '';
      open.push({
        id: branch.id,
        question: branch.question,
        status: branch.status,
        concept_id: isDoc(branch.restore_point) ? branch.restore_point.concept_id : undefined,
        selection: [...selection].length <= 300 ? selection : [...selection].slice(0, 300).join('') + '…',
        replies: ((branch.replies as unknown[]) ?? []).length,
        created_at: branch.created_at,
      });
    }
  }
  return open.sort((a, b) => ((a.created_at as number) || 0) - ((b.created_at as number) || 0));
}

export function sessionResume(r: Records, plan: Plan, limit = 8): Doc {
  if (!Number.isInteger(limit) || limit < 0 || limit > 20) throw new OperationError('invalid_request', 'recent_limit must be between 0 and 20');
  const position = r.setting<Doc>('position') ?? {};
  const focused = plan.route.includes(position.concept_id as string) ? context(r, plan) : null;
  const active = r.setting<string>('teaching/active_branch');
  return {
    position: r.setting('position'),
    context: focused,
    active_branch: active ? r.record('sidequestions', active) : null,
    due_explanations: due(r),
    unanswered_questions: r.records<Doc>('sidequestions').filter((q) => !q.answer_interaction_id),
    app_questions: appQuestions(r),
    recent_interactions: r.recentInteractions(limit),
  };
}

function recentForPrompt(item: Doc): Doc {
  const slim: Doc = {};
  for (const [k, v] of Object.entries(item)) if (k !== 'supplied_source_refs') slim[k] = v;
  slim.source_refs = ((item.source_refs as Doc[]) ?? []).map((ref) => Object.fromEntries(['source_id', 'unit_id'].filter((k) => k in ref).map((k) => [k, ref[k]])));
  return slim;
}

// ---- interactions ---------------------------------------------------------------------------------------------------

export function recordInteraction(r: Records, plan: Plan, request: Doc): Doc {
  const id = requireText(request, 'id');
  const text = requireText(request, 'text');
  const role = request.role;
  if (role !== 'user' && role !== 'assistant') throw new OperationError('invalid_request', 'role must be user or assistant');
  const conceptId = (request.concept_id as string | undefined) ?? null;
  const value: Doc = { id, role, text, concept_id: conceptId };
  if ('kind' in request) {
    if (!INTERACTION_KINDS.includes(request.kind as string)) throw new OperationError('invalid_request', 'kind must be one of: ' + INTERACTION_KINDS.join(', '));
    value.kind = request.kind;
  }
  const previous = r.interaction(id);
  if (previous) {
    if (Object.entries(value).some(([k, v]) => JSON.stringify(previous[k]) !== JSON.stringify(v)) || previous.kind !== value.kind) throw new OperationError('id_conflict', id);
    return previous;
  }
  if (conceptId !== null) validateConcept(plan, conceptId);
  const contextId = conceptId ?? ((r.setting<Doc>('position') ?? {}).concept_id as string | undefined);
  const concept = plan.concepts.find((c) => c.id === contextId) ?? {};
  const candidates = 'source_refs' in request ? request.source_refs : [...((concept.links as Doc[]) ?? []), ...((concept.exercises as Doc[]) ?? []), ...((concept.notations as Doc[]) ?? [])];
  if (!Array.isArray(candidates)) throw new OperationError('invalid_reference', 'source_refs must be a list');
  const refs: Doc[] = [];
  for (const ref of candidates as Doc[]) {
    sourceUnit(r, ref);
    const exact = { source_id: ref.source_id, revision: ref.revision, unit_id: ref.unit_id };
    if (!refs.some((x) => JSON.stringify(x) === JSON.stringify(exact))) refs.push(exact);
  }
  if ('source_refs' in request) value.supplied_source_refs = request.source_refs;
  value.source_refs = refs;
  value.source_context_concept_id = contextId ?? null;
  value.sequence = r.maxSequence() + 1;
  r.put('interactions', id, value);
  return value;
}

// ---- course memory ------------------------------------------------------------------------------------------------

const LIVE_MEMORY = ['active', 'suggested', 'confirmed', 'cleared'];
const IN_EFFECT = ['active', 'suggested', 'confirmed'];

export function memoryEntries(r: Records): Doc[] {
  return r.list<Doc>('memory').sort((a, b) => (a.created_at as number) - (b.created_at as number));
}

export function memoryForPrompt(r: Records): Doc {
  const entries = memoryEntries(r).filter((e) => LIVE_MEMORY.includes(e.status as string));
  const memory: Doc = {
    preferences: entries.filter((e) => e.kind === 'preference' && e.status === 'confirmed').map((e) => e.text),
    taught_terms: entries.filter((e) => e.kind === 'taught_term').map((e) => ({ term: e.text, concept_id: e.concept_id })),
    difficulties: entries.filter((e) => e.kind === 'difficulty' && e.status === 'active').map((e) => ({ id: e.id, idea: e.text })),
  };
  return Object.fromEntries(Object.entries(memory).filter(([, v]) => (v as unknown[]).length));
}

export function ideaKey(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(Boolean)
    .join(' ');
}

function memoryText(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new OperationError('invalid_request', 'A memory entry needs text');
  const text = value.split(/\s+/).filter(Boolean).join(' ');
  if (text.length > 300) throw new OperationError('invalid_request', 'A memory entry is at most 300 characters');
  return text;
}

function createMemory(r: Records, id: string, kind: string, text: string, conceptId: string, interactionIds: string[], teacher = false): [Doc, boolean] {
  const key = text.toLowerCase();
  for (const entry of memoryEntries(r)) {
    if (entry.kind !== kind) continue;
    const ids = entry.interaction_ids as string[];
    if (entry.status === 'deleted' && (ids.some((i) => interactionIds.includes(i)) || (teacher && (entry.text as string).toLowerCase() === key))) return [entry, false];
    if (IN_EFFECT.includes(entry.status as string) && (entry.text as string).toLowerCase() === key) {
      const merged = [...new Set([...ids, ...interactionIds])];
      if (merged.length !== ids.length) r.put('memory', entry.id as string, { ...entry, interaction_ids: merged, updated_at: now() });
      return [entry, false];
    }
  }
  const t = now();
  const entry = { id, kind, text, status: kind === 'preference' ? 'suggested' : 'active', concept_id: conceptId, interaction_ids: interactionIds, created_at: t, updated_at: t };
  r.put('memory', id, entry);
  return [entry, true];
}

/** memory.from_check: difficulties follow the check answers on one idea. */
export function fromCheck(r: Records, conceptId: string, idea: string): void {
  const key = ideaKey(idea);
  const answers = r
    .lessons()
    .flatMap((l) => l.steps as Doc[])
    .filter((s) => isDoc(s.answer) && isDoc(s.check) && ideaKey((s.check as Doc).idea as string) === key)
    .map((s) => s.answer as Doc)
    .sort((a, b) => (a.answered_at as number) - (b.answered_at as number));
  const latest = answers[answers.length - 1];
  const onIdea = new Set(answers.map((a) => a.interaction_id as string));
  const difficulties = memoryEntries(r).filter((e) => e.kind === 'difficulty');
  const current = difficulties.filter((e) => e.status === 'active' && (ideaKey(e.text as string) === key || (e.interaction_ids as string[]).some((i) => onIdea.has(i))));
  const t = now();
  if (latest.correct) {
    for (const entry of current) r.put('memory', entry.id as string, { ...entry, status: 'cleared', cleared_by: [latest.interaction_id], updated_at: t });
    return;
  }
  if (current.length) {
    const entry = current[0];
    const ids = entry.interaction_ids as string[];
    if (!ids.includes(latest.interaction_id as string)) r.put('memory', entry.id as string, { ...entry, interaction_ids: [...ids, latest.interaction_id], updated_at: t });
    return;
  }
  const cited = new Set(difficulties.flatMap((e) => e.interaction_ids as string[]));
  const misses: string[] = [];
  for (const answer of [...answers].reverse()) {
    if (answer.correct) break;
    if (!cited.has(answer.interaction_id as string)) misses.unshift(answer.interaction_id as string);
  }
  if (misses.length >= 2) createMemory(r, 'check:' + latest.interaction_id, 'difficulty', memoryText(idea), conceptId, misses);
}

/** memory.note: what a teaching turn's reply recorded. */
export function memoryNote(r: Records, plan: Plan, turnId: string, conceptId: string, interactionIds: string[], note: unknown): void {
  validateConcept(plan, conceptId);
  if (!isDoc(note) || !Array.isArray(note.entries ?? []) || !Array.isArray(note.cleared ?? []))
    throw new OperationError('invalid_request', 'A memory note is an object with entries and cleared lists');
  if (r.record('memory_notes', turnId)) return;
  const known = (ids: unknown) => {
    if (!Array.isArray(ids)) throw new OperationError('invalid_request', 'interaction_ids must be a list');
    return [...new Set(ids)].filter((i): i is string => typeof i === 'string' && !!r.interaction(i));
  };
  const own = known(interactionIds);
  const items = ((note.entries as unknown[]) ?? []).map((item, index) => {
    if (!isDoc(item)) throw new OperationError('invalid_request', 'Each memory entry is an object');
    return { index, item, text: memoryText(item.text), cited: known(item.interaction_ids ?? []) };
  });
  const recorded: string[] = [];
  for (const { index, item, text, cited } of items) {
    if (!['preference', 'taught_term', 'difficulty'].includes(item.kind as string)) continue;
    const [entry, created] = createMemory(r, `${turnId}:${index}`, item.kind as string, text, conceptId, [...new Set([...cited, ...own])], true);
    if (created) recorded.push(entry.id as string);
  }
  for (const id of (note.cleared as unknown[]) ?? []) {
    const entry = typeof id === 'string' ? (r.all('memory').get(id) as Doc | undefined) : undefined;
    if (entry && entry.kind === 'difficulty' && entry.status === 'active') r.put('memory', id as string, { ...entry, status: 'cleared', cleared_by: own, updated_at: now() });
  }
  r.putRecord('memory_notes', turnId, { turn_id: turnId, recorded });
}

// ---- preferences, widgets -------------------------------------------------------------------------------------------

export function language(r: Records): string {
  const stored = r.setting<Doc>('preferences') ?? {};
  return typeof stored.language === 'string' ? stored.language : 'en';
}

export const WIDGET_ORDER = ['plot', 'chemistry', 'python', 'figure'];
export function selectedWidgets(r: Records): string[] {
  const chosen = new Set(((r.setting<Doc>('widgets') ?? {}).ids as string[] | undefined) ?? []);
  return WIDGET_ORDER.filter((name) => chosen.has(name));
}

// ---- streams --------------------------------------------------------------------------------------------------------

export function streamStart(r: Records, plan: Plan, request: Doc): { turn: Doc; created: boolean } {
  const id = requireText(request, 'id');
  const conceptId = requireText(request, 'concept_id');
  validateConcept(plan, conceptId);
  const prompt = requireText(request, 'prompt');
  if ('record_user' in request && typeof request.record_user !== 'boolean') throw new OperationError('invalid_request', 'record_user must be boolean');
  const identity: Doc = { record_user: request.record_user ?? true, id, concept_id: conceptId, prompt, channel: request.channel ?? 'mainline' };
  if (!CHANNELS.includes(identity.channel as string)) throw new OperationError('invalid_channel', 'Unknown teaching channel');
  if ('chapter_id' in request) {
    const chapter = plan.chapters.find((c) => c.id === request.chapter_id);
    if (!chapter || (chapter.concept_ids as string[]).slice(-1)[0] !== conceptId) throw new OperationError('invalid_request', 'A chapter turn is anchored to the last section of its chapter');
    identity.chapter_id = chapter.id;
  }
  const old = r.turnWithSnapshots(id);
  const lang = request.language ?? (old ? (old.language ?? 'en') : language(r));
  if (typeof lang !== 'string' || !(lang in LANGUAGES)) throw new OperationError('invalid_language', 'Choose English or Simplified Chinese');
  identity.language = lang;
  if (old) {
    const defaults: Doc = { record_user: true, language: 'en' };
    if (Object.entries(identity).some(([k, v]) => JSON.stringify(k in old ? old[k] : (defaults[k] ?? null)) !== JSON.stringify(v))) throw new OperationError('id_conflict', id);
    return { turn: old, created: false };
  }
  if (identity.record_user) recordInteraction(r, plan, { id: 'stream-user:' + id, role: 'user', text: prompt, concept_id: conceptId });
  const ctx = context(r, plan, conceptId);
  const sourceRefs: Doc[] = [];
  const concept = ctx.concept as Doc;
  for (const field of ['links', 'exercises', 'notations']) {
    for (const ref of (concept[field] as Doc[] | undefined) ?? []) {
      const exact = { source_id: ref.source_id, revision: ref.revision, unit_id: ref.unit_id };
      if (!sourceRefs.some((x) => JSON.stringify(x) === JSON.stringify(exact))) sourceRefs.push(exact);
    }
  }
  ctx.sources = sourceRefs.map((ref) => ({ ...ref, ...sourceUnit(r, ref), stale: isStale(r, ref) }));
  const concepts = new Map(plan.concepts.map((c) => [c.id as string, c]));
  const route = clone(
    plan.route.filter((cid) => concepts.has(cid)).map((cid) => Object.fromEntries(['id', 'title', 'prerequisites'].filter((k) => k in concepts.get(cid)!).map((k) => [k, concepts.get(cid)![k]]))),
  );
  ctx.prerequisites = (ctx.prerequisites as Doc[]).map((c) => Object.fromEntries(PREREQUISITE_FIELDS.filter((k) => k in c).map((k) => [k, c[k]])));
  const session = sessionResume(r, plan);
  delete session.app_questions;
  delete session.context;
  session.recent_interactions = (session.recent_interactions as Doc[]).map(recentForPrompt);
  session.unanswered_questions = (session.unanswered_questions as Doc[]).filter((q) => q.status === 'open');
  const snapshot: Doc = { context: ctx, route, session, language: identity.language };
  if (plan.chapters.length) snapshot.chapters = clone(plan.chapters.map((c) => ({ id: c.id, title: c.title, concept_ids: c.concept_ids })));
  const profile = r.setting('profile');
  if (profile) snapshot.learner_profile = profile;
  const channel = identity.channel as string;
  const memory = memoryForPrompt(r);
  if (Object.keys(memory).length && !['build', 'consolidation', 'memory'].includes(channel)) snapshot.course_memory = memory;
  const widgets = selectedWidgets(r);
  if (widgets.length && !['build', 'consolidation', 'memory'].includes(channel)) snapshot.widgets = widgets;
  if (channel === PREPARED_STEP) {
    if (!isDoc(request.lesson_step)) throw new OperationError('invalid_request', 'A prepared step names its lesson_step');
    snapshot.lesson_step = request.lesson_step;
  }
  // A side question's turn carries its branch; side questions are lane A's, so a lesson step never has one here.
  const turn: Doc = {
    ...identity,
    source_refs: sourceRefs,
    prompt_snapshot: snapshot,
    attempt: 1,
    status: 'running',
    text: '',
    final_text: null,
    sequence: 0,
    started_at: now(),
    metrics: {},
    attempts: [],
    resume_requests: [],
    title: concept.title ?? null,
  };
  r.saveTurn(turn);
  return { turn, created: true };
}

/** Applies one stream event to a turn (streaming._apply); false when it is stale. */
function applyEvent(r: Records, plan: Plan, turn: Doc, event: Doc): boolean {
  if (event.attempt !== turn.attempt || turn.status !== 'running') return false;
  const sequence = event.sequence;
  if (typeof sequence !== 'number' || !Number.isInteger(sequence) || sequence <= 0) throw new OperationError('invalid_event', 'Positive sequence required');
  if (sequence <= (turn.sequence as number)) return false;
  if (sequence !== (turn.sequence as number) + 1) throw new OperationError('event_gap', 'Events must be applied in order');
  const elapsed = now() - (turn.started_at as number);
  const metrics = turn.metrics as Doc;
  switch (event.kind) {
    case 'delta':
      turn.text = (turn.text as string) + ((event.text as string) ?? '');
      if (!('first_delta_s' in metrics)) metrics.first_delta_s = elapsed;
      if ((turn.text as string).length >= 200 && !('first_200_chars_s' in metrics)) metrics.first_200_chars_s = elapsed;
      break;
    case 'final':
      turn.final_text = requireText(event, 'text');
      break;
    case 'complete': {
      if (!turn.final_text) throw new OperationError('missing_final', 'No authoritative final answer');
      const begin = performance.now();
      if (![...BACKGROUND, PREPARED_STEP].includes(turn.channel as string))
        recordInteraction(r, plan, { id: 'stream:' + turn.id, role: 'assistant', text: turn.final_text, concept_id: turn.concept_id, source_refs: turn.source_refs ?? [] });
      turn.text = turn.final_text;
      turn.status = 'completed';
      Object.assign(metrics, { full_s: elapsed, save_s: (performance.now() - begin) / 1000 });
      if (isDoc(event.usage)) metrics.usage = event.usage;
      break;
    }
    case 'failed':
      turn.status = 'failed';
      turn.error = event.error ?? 'Model connection ended before completion';
      break;
    default:
      throw new OperationError('invalid_event', String(event.kind));
  }
  turn.sequence = sequence;
  return true;
}

export function streamEvents(r: Records, plan: Plan, id: string, attempt: number, events: Doc[]): { turn: Doc; ignored?: boolean } {
  const turn = r.turn(id);
  if (!turn) throw new OperationError('unknown_turn', id);
  const applied = events.map((e) => applyEvent(r, plan, turn, { ...e, attempt }));
  if (!applied.some(Boolean)) return { turn, ignored: true };
  r.saveTurn(turn);
  return { turn };
}

export function streamPause(r: Records, id: string): Doc {
  const turn = r.turn(id);
  if (!turn) throw new OperationError('unknown_turn', id);
  if (turn.status === 'running') {
    turn.status = 'paused';
    r.saveTurn(turn);
  }
  return turn;
}

export function streamRecover(r: Records): string[] {
  const recovered: string[] = [];
  for (const { id } of r.db.all<{ id: string }>("SELECT id FROM turns WHERE status = 'running' ORDER BY id")) {
    const turn = r.turn(id)!;
    turn.status = 'interrupted';
    turn.error = 'Learning server stopped; regenerate to resume this lesson';
    r.saveTurn(turn);
    recovered.push(id);
  }
  return recovered;
}

/** A prepared step becomes the mainline turn Continue asked for (streaming.reveal). */
function reveal(r: Records, plan: Plan, turn: Doc): Doc {
  if (turn.channel !== PREPARED_STEP) throw new OperationError('invalid_transition', 'Only a prepared step is revealed');
  Object.assign(turn, { channel: 'mainline', record_user: true, revealed_at: now() });
  recordInteraction(r, plan, { id: 'stream-user:' + turn.id, role: 'user', text: turn.prompt, concept_id: turn.concept_id });
  if (turn.status === 'completed')
    recordInteraction(r, plan, { id: 'stream:' + turn.id, role: 'assistant', text: turn.final_text, concept_id: turn.concept_id, source_refs: turn.source_refs ?? [] });
  r.saveTurn(turn);
  return turn;
}

// ---- lessons (throughline/lessons.py) ---------------------------------------------------------------------------------

export const MAX_STEPS = 8;
const MAX_TITLE = 200;
const MAX_OPTIONS = 5;
const MAX_CHECK_TEXT = 1000;
export const UNSURE = 'unsure';

function stepTitle(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > MAX_TITLE) throw new OperationError('invalid_plan', `A step title must be text of at most ${MAX_TITLE} characters`);
  return value.trim();
}

function checkText(value: unknown, limit = MAX_CHECK_TEXT): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > limit) throw new OperationError('invalid_check', `Check question text must be nonempty and at most ${limit} characters`);
  return value.trim();
}

function check(value: unknown, seed: string): Doc {
  if (!isDoc(value)) throw new OperationError('invalid_check', 'A check question is {idea, question, options, correct}');
  const options = value.options;
  const correct = value.correct;
  if (!Array.isArray(options) || options.length < 2 || options.length > MAX_OPTIONS) throw new OperationError('invalid_check', `A check question has 2 to ${MAX_OPTIONS} options`);
  if (typeof correct !== 'number' || !Number.isInteger(correct) || correct < 0 || correct >= options.length) throw new OperationError('invalid_check', 'correct must be the index of an option');
  const cleaned = options.map((option) => {
    if (!isDoc(option)) throw new OperationError('invalid_check', 'Each option is {text, explanation}');
    return { text: checkText(option.text, MAX_TITLE * 2), explanation: checkText(option.explanation) };
  });
  if (new Set(cleaned.map((o) => o.text)).size < cleaned.length) throw new OperationError('invalid_check', 'Options repeat a text');
  // Shuffled once, as the Python app shuffles them (random.Random(turn id)), so the correct one is not always first.
  const order = pyShuffle([...cleaned.keys()], seed);
  return { idea: checkText(value.idea, MAX_TITLE), question: checkText(value.question), options: order.map((i) => cleaned[i]), correct: order.indexOf(correct) };
}

function readLessonOrFail(r: Records, id: string): Doc {
  const lesson = r.lesson(id);
  if (!lesson) throw new OperationError('unknown_lesson', id);
  return lesson;
}

function current(lesson: Doc): Doc {
  if (lesson.replaced_by) throw new OperationError('lesson_replaced', 'A new lesson replaced this one');
  return lesson;
}

const steps = (lesson: Doc) => lesson.steps as Doc[];
const started = (r: Records, step: Doc) => !!step.turn_id && !!r.db.get('SELECT 1 FROM turns WHERE id = ?', step.turn_id as string);

export function lessonBegin(r: Records, plan: Plan, request: Doc): { lesson: Doc; created: boolean; replaced?: string[] } {
  const id = requireText(request, 'id');
  const conceptId = requireText(request, 'concept_id');
  validateConcept(plan, conceptId);
  const old = r.lesson(id);
  if (old) {
    if (old.concept_id !== conceptId) throw new OperationError('id_conflict', id);
    return { lesson: old, created: false };
  }
  const titles = request.steps;
  if (!Array.isArray(titles) || titles.length < 1 || titles.length > MAX_STEPS) throw new OperationError('invalid_plan', `A lesson plan has 1 to ${MAX_STEPS} steps`);
  const focus = request.request ?? '';
  if (typeof focus !== 'string') throw new OperationError('invalid_request', 'request must be a string');
  const outline = (request.outline as unknown[] | undefined) || [];
  if (!Array.isArray(outline) || outline.length > MAX_STEPS) throw new OperationError('invalid_plan', `A lesson outline has at most ${MAX_STEPS} steps`);
  const t = now();
  const lesson: Doc = { id, concept_id: conceptId, request: focus.trim(), created_at: t, steps: titles.map((title) => ({ title: stepTitle(title), added: false })) };
  if (outline.length) lesson.outline = outline.map(stepTitle);
  const replaced: string[] = [];
  for (const earlier of r.lessons(conceptId)) {
    if (!earlier.replaced_by) {
      delete earlier.prepared;
      r.saveLesson({ ...earlier, replaced_by: id, replaced_at: t });
      replaced.push(earlier.id as string);
    }
  }
  r.saveLesson(lesson);
  return { lesson, created: true, replaced };
}

export function lessonStep(r: Records, plan: Plan, request: Doc): { lesson: Doc; number: number; created: boolean } {
  const lesson = readLessonOrFail(r, requireText(request, 'id'));
  const turnId = requireText(request, 'turn_id');
  const requestId = request.request_id as string | undefined;
  const list = steps(lesson);
  for (const [index, item] of list.entries()) {
    if (item.turn_id === turnId || (requestId && item.request_id === requestId)) return { lesson, number: index + 1, created: false };
  }
  current(lesson);
  for (const item of list) if (item.turn_id && !started(r, item)) delete item.turn_id;
  const taught = list.filter((item) => item.turn_id);
  if (taught.length && r.turn(taught[taught.length - 1].turn_id as string)!.status !== 'completed') throw new OperationError('step_unfinished', 'Finish the current step first');
  if (taught.length === list.length) throw new OperationError('lesson_finished', 'This lesson has no steps left');
  const entry = list[taught.length];
  const turn = r.turn(turnId);
  const hidden = [lesson.prepared, entry.written];
  delete lesson.prepared;
  delete entry.written;
  if (turn && hidden.includes(turnId)) reveal(r, plan, turn);
  else if (turn && turn.channel === PREPARED_STEP) throw new OperationError('not_prepared', 'This turn is not the prepared step of the lesson');
  entry.turn_id = turnId;
  if (typeof requestId === 'string' && requestId) entry.request_id = requestId;
  r.saveLesson(lesson);
  return { lesson, number: taught.length + 1, created: true };
}

export function lessonPrepare(r: Records, id: string, turnId: string | null): { lesson: Doc; previous: unknown } {
  const lesson = readLessonOrFail(r, id);
  const previous = lesson.prepared;
  if (turnId === null) delete lesson.prepared;
  else {
    current(lesson);
    const turn = r.turnWithSnapshots(turnId);
    const ahead = ((turn?.prompt_snapshot as Doc | undefined)?.lesson_step as Doc | undefined) ?? {};
    if (!turn || turn.channel !== PREPARED_STEP || ahead.lesson_id !== lesson.id) throw new OperationError('not_prepared', 'Prepare a step with a prepared_step turn of this lesson');
    if (ahead.number !== steps(lesson).filter((s) => s.turn_id).length + 1) throw new OperationError('not_prepared', 'A prepared step is the next step of the lesson');
    lesson.prepared = turnId;
  }
  r.saveLesson(lesson);
  return { lesson, previous };
}

export function lessonReply(r: Records, request: Doc): { lesson: Doc; changed: boolean } {
  const lesson = readLessonOrFail(r, requireText(request, 'id'));
  const turnId = requireText(request, 'turn_id');
  const list = steps(lesson);
  const index = list.findIndex((item) => item.turn_id === turnId);
  if (index < 0) throw new OperationError('unknown_step', turnId);
  const turn = r.turn(turnId);
  if (!turn || turn.status !== 'completed') throw new OperationError('step_unfinished', 'Only a completed step has a reply');
  const entry = list[index];
  if (entry.replied) return { lesson, changed: false };
  let title = 'title' in request ? stepTitle(request.title) : null;
  const checked = 'check' in request ? check(request.check, turnId) : null;
  let revised: Doc[] | null = null;
  if ('remaining' in request && !list.slice(index + 1).some((item) => item.turn_id)) {
    const remaining = request.remaining;
    if (!Array.isArray(remaining) || index + 1 + remaining.length > MAX_STEPS) throw new OperationError('invalid_plan', `A lesson plan has at most ${MAX_STEPS} steps`);
    const added = new Set(list.filter((item) => item.added).map((item) => item.title as string));
    revised = [];
    for (const item of remaining) {
      if (!isDoc(item) || typeof (item.added ?? false) !== 'boolean') throw new OperationError('invalid_plan', 'Each remaining step is {title, added}');
      const text = stepTitle(item.title);
      if (revised.some((r) => r.title === text)) throw new OperationError('invalid_plan', 'Remaining steps repeat a title');
      revised.push({ title: text, added: (item.added as boolean) || added.has(text) });
    }
  }
  const outline = lesson.outline as string[] | undefined;
  if (revised === null && index === 0 && outline?.length && list.length === 1) {
    revised = outline.slice(1).map((t) => ({ title: t, added: false }));
    title = title || outline[0];
  }
  if (title) entry.title = title;
  if (revised !== null) lesson.steps = [...list.slice(0, index + 1), ...revised];
  if (checked) entry.check = checked;
  entry.replied = true;
  r.saveLesson(lesson);
  return { lesson, changed: true };
}

export function lessonAnswer(r: Records, plan: Plan, request: Doc): { lesson: Doc; answer: Doc; changed: boolean } {
  const lesson = readLessonOrFail(r, requireText(request, 'id'));
  const turnId = requireText(request, 'turn_id');
  const list = steps(lesson);
  const index = list.findIndex((item) => item.turn_id === turnId);
  if (index < 0) throw new OperationError('unknown_step', turnId);
  const entry = list[index];
  const question = entry.check as Doc | undefined;
  if (!question) throw new OperationError('no_check', 'This step has no check question');
  const choice = request.choice;
  const options = question.options as Doc[];
  if (choice !== UNSURE && (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0 || choice >= options.length))
    throw new OperationError('invalid_choice', 'Choose an option or "unsure"');
  if (entry.answer) {
    if ((entry.answer as Doc).choice !== choice) throw new OperationError('already_answered', 'This check question is already answered');
    return { lesson, answer: entry.answer as Doc, changed: false };
  }
  current(lesson);
  if (list.slice(index + 1).some((item) => started(r, item))) throw new OperationError('check_closed', 'The next step has started');
  const chosen = choice === UNSURE ? "I'm not sure" : (options[choice as number].text as string);
  const interaction = recordInteraction(r, plan, {
    id: 'check-answer:' + turnId,
    role: 'user',
    kind: 'check_answer',
    concept_id: lesson.concept_id,
    text: `Check question: ${question.question}\nAnswer: ${chosen}`,
    source_refs: [],
  });
  entry.answer = { choice, unsure: choice === UNSURE, correct: choice === question.correct, interaction_id: interaction.id, answered_at: now() };
  r.saveLesson(lesson);
  fromCheck(r, lesson.concept_id as string, question.idea as string);
  return { lesson, answer: entry.answer as Doc, changed: true };
}

// ---- position ---------------------------------------------------------------------------------------------------------

/** mainline.enter with its checkpoint receipt (api.py): a retried request replays. */
export function mainlineEnter(r: Records, plan: Plan, request: Doc): Doc {
  const requestId = requireText(request, 'request_id');
  const receipt = r.record<Doc>('checkpoint_receipts', requestId);
  const asked = { op: 'mainline.enter', ...request };
  if (receipt) {
    if (pyDumps(receipt.request) !== pyDumps(asked)) throw new OperationError('id_conflict', requestId);
    return { replayed: true, position: r.setting('position'), original_result: receipt.result };
  }
  const conceptId = requireText(request, 'concept_id');
  validateConcept(plan, conceptId);
  const active = r.setting<string>('teaching/active_branch');
  if (active && r.record('sidequestions', active)) throw new OperationError('active_branch', 'Continue or answer the active sidequestion first');
  const position = { concept_id: conceptId, goal: requireText(request, 'goal'), next_step: requireText(request, 'next_step'), progress: request.progress ?? '' };
  r.putSetting('position', position);
  const result = { position, due_explanations: due(r) };
  r.putRecord('checkpoint_receipts', requestId, { request: asked, result });
  return { ...result, replayed: false };
}

export function deferredList(r: Records): Doc[] {
  return r.list<Doc>('deferred_explanations').map((item) => ({
    ...item,
    question: (r.interaction(item.interaction_id as string) ?? {}).text ?? '',
    provisional_answer: (r.interaction(item.provisional_answer_interaction_id as string) ?? {}).text ?? '',
  }));
}

export function courseChangeHistory(r: Records): Doc[] {
  return r
    .list<Doc>('course_change')
    .sort((a, b) => (a.created_at as number) - (b.created_at as number))
    .slice(-10)
    .map((c) => ({ request: c.request, status: c.status }));
}

export function keyPointsOf(r: Records, conceptId: string): Doc | null {
  return (r.all('key_points').get(conceptId) as Doc | undefined) ?? null;
}

export function preparationReady(r: Records, conceptId: string): Doc | null {
  // preparation.view's `ready`: the latest ready job of the section, with its payload. Preparation itself (running
  // jobs in the background) is lane A's; reconcile is not run here, so a job the Python app would mark stale is used.
  const jobs = r
    .list<Doc>('preparation_jobs')
    .sort((a, b) => ((a.created_at as number) || 0) - ((b.created_at as number) || 0))
    .filter((j) => j.concept_id === conceptId && j.status === 'ready');
  const job = jobs[jobs.length - 1];
  if (!job) return null;
  const payload = r.all('preparation_payloads').get(job.id as string) as Doc | undefined;
  return payload ? { ...job, ...Object.fromEntries(['snapshot', 'content'].filter((k) => k in payload).map((k) => [k, payload[k]])) } : job;
}
