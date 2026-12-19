// Course memory (throughline/memory.py, ADR 0010): confirmed preferences, taught terms and difficulties the teacher
// keeps about one course. Entries are facts citing the interactions behind them; they are never evidence and never come
// from learner annotations. The operations (core/ops/memory.ts) and the lesson flow (a check answer, a turn's memory
// note) share these functions. Semantics, error codes, messages and the stored shapes are the Python app's.

import type { Doc } from '../db/record';
import { OperationError, type Records } from './records';
import { now, recordInteraction, requireText, validateConcept, type Plan } from './operations';
import { pyCasefold, pyLen, pySlice, pySplit, pyStr, pyStrip } from './pystr';

export const KINDS = ['preference', 'taught_term', 'difficulty'];
/** What a new entry saying the same thing merges into. */
export const IN_EFFECT = ['active', 'suggested', 'confirmed'];
/** The rest are deleted, merged or pruned. */
export const LIVE = [...IN_EFFECT, 'cleared'];
export const MAX_TEXT = 300;

const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const unique = <T>(values: T[]): T[] => [...new Set(values)];
const sameList = (a: unknown[], b: unknown) => Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

function memoryText(value: unknown): string {
  if (typeof value !== 'string' || !pyStrip(value)) throw new OperationError('invalid_request', 'A memory entry needs text');
  const text = pySplit(value).join(' ');
  if (pyLen(text) > MAX_TEXT) throw new OperationError('invalid_request', `A memory entry is at most ${MAX_TEXT} characters`);
  return text;
}

/** The cited interactions that exist, each once (memory._ids). */
function knownIds(r: Records, value: unknown): string[] {
  if (!Array.isArray(value)) throw new OperationError('invalid_request', 'interaction_ids must be a list');
  return unique(value).filter((i): i is string => typeof i === 'string' && !!r.interaction(i));
}

/** Every entry, oldest first. */
export function memoryEntries(r: Records): Doc[] {
  return r.list<Doc>('memory').sort((a, b) => (a.created_at as number) - (b.created_at as number));
}

const entryOf = (r: Records, id: unknown): Doc | null => (typeof id === 'string' ? ((r.all('memory').get(id) as Doc | undefined) ?? null) : null);

/** memory.view */
export function memoryView(r: Records): Doc {
  return { entries: memoryEntries(r).filter((e) => LIVE.includes(e.status as string)) };
}

/** What the teacher may rely on: confirmed preferences, taught terms and current difficulties (memory.for_prompt). */
export function memoryForPrompt(r: Records): Doc {
  const entries = memoryView(r).entries as Doc[];
  const memory: Doc = {
    preferences: entries.filter((e) => e.kind === 'preference' && e.status === 'confirmed').map((e) => e.text),
    taught_terms: entries.filter((e) => e.kind === 'taught_term').map((e) => ({ term: e.text, concept_id: e.concept_id })),
    difficulties: entries.filter((e) => e.kind === 'difficulty' && e.status === 'active').map((e) => ({ id: e.id, idea: e.text })),
  };
  return Object.fromEntries(Object.entries(memory).filter(([, v]) => (v as unknown[]).length));
}

/** Adds an entry, merges it into a live one saying the same thing, or refuses it when a deleted entry of the kind cites
 * any of the same interactions or, for the teacher's notes, says the same thing (memory._create). Returns the entry
 * (the one found, as it was before any merge, when nothing was added) and whether it was added. */
function createMemory(r: Records, id: string, kind: string, text: string, conceptId: string | null, interactionIds: string[], teacher = false): [Doc, boolean] {
  const key = pyCasefold(text);
  for (const entry of memoryEntries(r)) {
    if (entry.kind !== kind) continue;
    const ids = entry.interaction_ids as string[];
    if (entry.status === 'deleted' && (ids.some((i) => interactionIds.includes(i)) || (teacher && pyCasefold(entry.text as string) === key))) return [entry, false];
    if (IN_EFFECT.includes(entry.status as string) && pyCasefold(entry.text as string) === key) {
      const merged = unique([...ids, ...interactionIds]);
      if (!sameList(merged, ids)) r.put('memory', entry.id as string, { ...entry, interaction_ids: merged, updated_at: now() });
      return [entry, false];
    }
  }
  const t = now();
  const entry = { id, kind, text, status: kind === 'preference' ? 'suggested' : 'active', concept_id: conceptId, interaction_ids: interactionIds, created_at: t, updated_at: t };
  return [r.put('memory', id, entry), true];
}

function liveEntry(r: Records, request: Doc): Doc {
  const entry = entryOf(r, requireText(request, 'id'));
  if (!entry || !LIVE.includes(entry.status as string)) throw new OperationError('unknown_memory_entry', request.id as string);
  return entry;
}

/** memory.save: the learner edits an entry's text; a new id with a kind adds an entry. */
export function memorySave(r: Records, plan: Plan, request: Doc): Doc {
  const id = requireText(request, 'id');
  const text = memoryText(request.text);
  if (entryOf(r, id)) {
    const entry = liveEntry(r, request);
    return { entry: r.put('memory', id, { ...entry, text, updated_at: now() }) };
  }
  if (!KINDS.includes(request.kind as string)) throw new OperationError('invalid_request', 'kind must be preference, taught_term or difficulty');
  const conceptId = request.kind === 'preference' && !request.concept_id ? null : requireText(request, 'concept_id');
  if (conceptId) validateConcept(plan, conceptId);
  const [entry, recorded] = createMemory(r, id, request.kind as string, text, conceptId, knownIds(r, 'interaction_ids' in request ? request.interaction_ids : []));
  if (!recorded) throw new OperationError('memory_exists', 'The course memory already has or deleted this entry');
  return { entry };
}

/** memory.delete: final; the entry stays as a tombstone. */
export function memoryDelete(r: Records, request: Doc): Doc {
  const entry = liveEntry(r, request);
  r.put('memory', entry.id as string, { ...entry, status: 'deleted', updated_at: now() });
  return { deleted: entry.id };
}

/** memory.confirm */
export function memoryConfirm(r: Records, request: Doc): Doc {
  const entry = liveEntry(r, request);
  if (entry.kind !== 'preference') throw new OperationError('invalid_request', 'Only a suggested preference is confirmed');
  return { entry: r.put('memory', entry.id as string, { ...entry, status: 'confirmed', updated_at: now() }) };
}

/** The memory note a teaching turn ended with, recorded once per turn (memory.note after its turn_id and concept_id
 * are read). Entries of unknown kinds are skipped, a malformed note is refused whole. */
export function memoryNote(r: Records, plan: Plan, turnId: string, conceptId: string, interactionIds: unknown, note: unknown): Doc {
  validateConcept(plan, conceptId);
  if (!isDoc(note) || !Array.isArray('entries' in note ? note.entries : []) || !Array.isArray('cleared' in note ? note.cleared : []))
    throw new OperationError('invalid_request', 'A memory note is an object with entries and cleared lists');
  if (r.record('memory_notes', turnId)) return { recorded: [], skipped: [], replayed: true };
  const own = knownIds(r, interactionIds);
  const items = (('entries' in note ? note.entries : []) as unknown[]).map((item, index) => {
    if (!isDoc(item)) throw new OperationError('invalid_request', 'Each memory entry is an object');
    return { index, item, text: memoryText(item.text), cited: knownIds(r, 'interaction_ids' in item ? item.interaction_ids : []) };
  });
  const recorded: Doc[] = [];
  const skipped: Doc[] = [];
  for (const { index, item, text, cited } of items) {
    if (!KINDS.includes(item.kind as string)) {
      skipped.push({ text, reason: 'unknown_kind' });
      continue;
    }
    const [entry, created] = createMemory(r, `${turnId}:${index}`, item.kind as string, text, conceptId, unique([...cited, ...own]), true);
    if (created) recorded.push(entry);
    else skipped.push({ text, reason: entry.status === 'deleted' ? 'deleted' : 'exists' });
  }
  for (const id of ('cleared' in note ? note.cleared : []) as unknown[]) {
    const entry = entryOf(r, id);
    if (entry && entry.kind === 'difficulty' && entry.status === 'active') r.put('memory', id as string, { ...entry, status: 'cleared', cleared_by: own, updated_at: now() });
  }
  r.putRecord('memory_notes', turnId, { turn_id: turnId, recorded: recorded.map((e) => e.id) });
  return { recorded, skipped };
}

// ---- skipped exercises ----------------------------------------------------------------------------------------------

/** The preference a repeated skip reason suggests, in each teaching language (ADR 0011). */
export const SKIP_PREFERENCES: Record<string, Record<string, string>> = {
  en: { too_easy: 'Harder exercises, without routine ones', too_tedious: 'Fewer long calculations', not_relevant: 'Only exercises relevant to my goals' },
  'zh-CN': { too_easy: '练习难一些，少出常规题', too_tedious: '少一些冗长的计算', not_relevant: '只出与我的学习目标相关的练习' },
};

/** preferences.view: the course's presentation preferences over the defaults. */
export function coursePreferences(r: Records): Doc {
  const stored = r.setting<Doc>('preferences') ?? {};
  const known = Object.fromEntries(Object.entries(stored).filter(([k]) => k === 'language'));
  return { preferences: { language: 'en', ...known } };
}

/** Once two exercises are skipped with the same reason, suggests the matching preference citing those skips
 * (memory.suggest_from_skips). Returns the suggested entry, or null. */
export function suggestFromSkips(r: Records, reason: string, conceptId: string): Doc | null {
  const skips = r
    .list<Doc>('practice_tasks')
    .sort((a, b) => ((a.skipped_at as number) ?? 0) - ((b.skipped_at as number) ?? 0))
    .filter((t) => t.status === 'skipped' && t.skip_reason === reason)
    .map((t) => t.id as string);
  const text = SKIP_PREFERENCES[(coursePreferences(r).preferences as Doc).language as string][reason];
  for (const entry of memoryEntries(r)) {
    if (entry.kind === 'preference' && (entry.skip_reason === reason || pyCasefold(entry.text as string) === pyCasefold(text))) {
      const cited = unique([...((entry.skip_ids as string[] | undefined) ?? []), ...skips]);
      if (entry.status !== 'deleted' && !sameList(cited, entry.skip_ids)) r.put('memory', entry.id as string, { ...entry, skip_ids: cited, updated_at: now() });
      return null;
    }
  }
  if (skips.length < 2) return null;
  const t = now();
  return r.put('memory', 'skip:' + reason, {
    id: 'skip:' + reason,
    kind: 'preference',
    text,
    status: 'suggested',
    concept_id: conceptId,
    interaction_ids: [],
    skip_ids: skips,
    skip_reason: reason,
    created_at: t,
    updated_at: t,
  });
}

// ---- check answers --------------------------------------------------------------------------------------------------

/** When two check questions test the same idea: their `idea` texts match ignoring case, punctuation and spacing. Python's
 * `[\W_]+` with Unicode 15; JavaScript's \p{L}\p{N} is a superset only on code points unassigned there. */
export function ideaKey(text: string): string {
  return pySplit(pyCasefold(text.normalize('NFKC')).replace(/[^\p{L}\p{N}\p{Mn}\p{Mc}\p{Pc}]+|_+/gu, ' ')).join(' ');
}

/** Keeps difficulties in step with check answers on one idea, after a check answer is recorded (memory.from_check). */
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

// ---- consolidation --------------------------------------------------------------------------------------------------

function refuse(message: string): never {
  throw new OperationError('invalid_consolidation', message);
}

const keysOnly = (value: Doc, allowed: string[]) => Object.keys(value).every((k) => allowed.includes(k));

/** memory.consolidate: applies a section-end consolidation once per turn (merge duplicates, prune stale entries);
 * refused whole. */
export function memoryConsolidate(r: Records, plan: Plan, request: Doc): Doc {
  const turnId = requireText(request, 'turn_id');
  const conceptId = requireText(request, 'concept_id');
  validateConcept(plan, conceptId);
  if (r.record('memory_consolidations', turnId)) return { changed: [], replayed: true };
  const reply = request.reply;
  if (!isDoc(reply) || !keysOnly(reply, ['merge', 'prune'])) refuse('A consolidation is an object with only merge and prune lists');
  const merges = 'merge' in reply ? reply.merge : [];
  const prunes = 'prune' in reply ? reply.prune : [];
  if (!Array.isArray(merges) || !Array.isArray(prunes)) refuse('merge and prune must be lists');
  const changed: string[] = [];
  const live = (id: unknown): Doc => {
    const entry = entryOf(r, id);
    if (!entry || !LIVE.includes(entry.status as string)) refuse(`${pyStr(id)} is not a live memory entry`);
    if (changed.includes(id as string)) refuse(`${pyStr(id)} is changed twice`);
    changed.push(id as string);
    return entry;
  };
  const merged: [Doc, Doc[]][] = [];
  for (const item of merges) {
    if (
      !isDoc(item) ||
      Object.keys(item).length !== 2 ||
      !('into' in item) ||
      !('entries' in item) ||
      !Array.isArray(item.entries) ||
      !item.entries.length
    )
      refuse('Each merge is {into, entries} with at least one entry to fold in');
    const into = live(item.into);
    const others = (item.entries as unknown[]).map(live);
    // Same status too, so a suggested preference never merges into, or out of, a confirmed one.
    if (others.some((e) => e.kind !== into.kind || e.status !== into.status)) refuse('Only entries of the same kind and status merge');
    merged.push([into, others]);
  }
  const pruned: [Doc, string][] = [];
  for (const item of prunes) {
    if (!isDoc(item) || typeof item.reason !== 'string' || !pyStrip(item.reason)) refuse('Each prune is {id, reason}');
    const entry = live(item.id);
    if (entry.kind === 'preference' && entry.status === 'confirmed') refuse('A confirmed preference is removed only by the learner');
    pruned.push([entry, pySlice(pySplit(item.reason as string).join(' '), MAX_TEXT)]);
  }
  const t = now();
  for (const [into, others] of merged) {
    const ids = unique([...(into.interaction_ids as string[]), ...others.flatMap((e) => e.interaction_ids as string[])]);
    const skips = unique([...((into.skip_ids as string[] | undefined) ?? []), ...others.flatMap((e) => (e.skip_ids as string[] | undefined) ?? [])]);
    r.put('memory', into.id as string, { ...into, interaction_ids: ids, ...(skips.length ? { skip_ids: skips } : {}), consolidated_by: turnId, updated_at: t });
    for (const entry of others) r.put('memory', entry.id as string, { ...entry, status: 'merged', merged_into: into.id, consolidated_by: turnId, updated_at: t });
  }
  for (const [entry, reason] of pruned) r.put('memory', entry.id as string, { ...entry, status: 'pruned', pruned_reason: reason, consolidated_by: turnId, updated_at: t });
  r.putRecord('memory_consolidations', turnId, {
    turn_id: turnId,
    concept_id: conceptId,
    created_at: t,
    merge: merged.map(([into, others]) => ({ into: into.id, entries: others.map((e) => e.id) })),
    prune: pruned.map(([entry, reason]) => ({ id: entry.id, reason })),
  });
  return { changed };
}

/** memory.consolidations */
export function memoryConsolidations(r: Records): Doc {
  return { consolidations: r.records<Doc>('memory_consolidations').sort((a, b) => (a.created_at as number) - (b.created_at as number)) };
}

// ---- requests -------------------------------------------------------------------------------------------------------

/** memory.request: the learner says what the teacher should remember; the message is an interaction. */
export function memoryRequest(r: Records, plan: Plan, request: Doc): Doc {
  const id = requireText(request, 'id');
  const conceptId = requireText(request, 'concept_id');
  validateConcept(plan, conceptId);
  const text = pyStrip(requireText(request, 'text'));
  const existing = r.all('memory_requests').get(id) as Doc | undefined;
  if (existing) return { request: existing, created: false };
  recordInteraction(r, plan, { id: 'memory-request:' + id, role: 'user', text, concept_id: conceptId });
  return {
    request: r.put('memory_requests', id, { id, text, concept_id: conceptId, turn_id: 'memory-' + id, created_at: now() }),
    created: true,
  };
}

/** memory.requests */
export function memoryRequests(r: Records): Doc {
  return { requests: r.list<Doc>('memory_requests').sort((a, b) => (a.created_at as number) - (b.created_at as number)) };
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) throw new OperationError('invalid_memory_reply', 'remember and forget are lists of strings');
  return unique(value as string[]);
}

/** memory.answer: applies the reply to a memory request once; a malformed reply changes no entry. */
export function memoryAnswer(r: Records, request: Doc): Doc {
  const id = requireText(request, 'id');
  const record = r.all('memory_requests').get(id) as Doc | undefined;
  if (!record) throw new OperationError('unknown_memory_request', id);
  if ('reply' in record) return { request: record, replayed: true };
  const reply = request.reply;
  const live = new Map(memoryEntries(r).filter((e) => e.kind === 'preference' && IN_EFFECT.includes(e.status as string)).map((e) => [e.id as string, e]));
  let remember: string[];
  let forget: string[];
  try {
    if (!isDoc(reply) || !keysOnly(reply, ['reply', 'remember', 'forget']) || typeof reply.reply !== 'string' || !pyStrip(reply.reply))
      throw new OperationError('invalid_memory_reply', 'A memory reply is an object with reply, remember and forget');
    remember = stringList('remember' in reply ? reply.remember : []).map(memoryText);
    forget = stringList('forget' in reply ? reply.forget : []);
    if (forget.some((i) => !live.has(i))) throw new OperationError('invalid_memory_reply', 'forget names only listed preferences');
  } catch (error) {
    if (!(error instanceof OperationError)) throw error;
    return { request: r.put('memory_requests', id, { ...record, error: error.message }), refused: true };
  }
  const cited = ['memory-request:' + id];
  const remembered: string[] = [];
  remember.forEach((text, index) => {
    let [entry] = createMemory(r, `${record.turn_id}:${index}`, 'preference', text, null, cited);
    if (entry.status !== 'deleted') {
      entry = r.put('memory', entry.id as string, { ...entry, status: 'confirmed', updated_at: now() });
      remembered.push(entry.id as string);
    }
  });
  for (const entryId of forget) r.put('memory', entryId, { ...live.get(entryId)!, status: 'deleted', updated_at: now() });
  return {
    request: r.put('memory_requests', id, { ...record, reply: pyStrip((reply as Doc).reply as string), remembered, forgotten: forget, answered_at: now() }),
  };
}
