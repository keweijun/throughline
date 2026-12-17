// Background jobs over chat interactions (throughline/background.py): a persistent, optional hand-off of messages to a
// host's small model, whose notes are reviewed before they count. Derived notes never replace learning evidence. These
// operations date from the chat era and are ported as they are.

import { createHash } from 'node:crypto';
import type { Doc } from '../db/record';
import { pyDumps } from '../db/record';
import { OperationError, type Records } from '../course/records';
import type { Plan } from '../course/operations';
import { context } from './curriculum';
import { sourceUnit } from './sources';
import { get, isDoc, pyEq, pyStr, requireText, truthy } from './python';
import type { OpContext, Operations } from './registry';

const STATE_NAMESPACES = ['course', 'curriculum', 'sources', 'interactions', 'evidence', 'evidence_deferred', 'evidence_resolutions', 'sidequestions', 'teaching', 'deferred_explanations'];
const FALLBACK_MODEL = 'gpt-6-luna'; // the documented default auxiliary model when the learner chose none
// The small model when the learner has not chosen one. `SAME_AS_TEACHER` picks the teacher's.
const DEFAULT_SMALL_MODEL = 'gpt-6.1-terra';
const SAME_AS_TEACHER = 'teacher';
// Old courses stored their format in course/schema, which the converted course keeps as PRAGMA user_version; the
// fingerprint counts it as the Python app did, so a fingerprint is the same in both.
const OLD_SCHEMA = { version: 7 };

export function smallModel(settings: Doc | null): string | null {
  const chosen = (get(settings ?? {}, 'small_model') as string) || '';
  if (chosen === SAME_AS_TEACHER) return (get(settings ?? {}, 'model') as string) || null;
  return chosen || DEFAULT_SMALL_MODEL;
}

/** The learner's Teacher settings ({model, small_model}); the command entry point sets this before running an operation. */
let teacherModels: () => Doc = () => ({});
export function setTeacherModels(read: () => Doc): void {
  teacherModels = read;
}

/** json.dumps(value, sort_keys=True, ensure_ascii=False). */
function sortedDumps(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(sortedDumps).join(', ') + ']';
  if (isDoc(value)) {
    const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
    return '{' + keys.map((k) => pyDumps(k) + ': ' + sortedDumps(value[k])).join(', ') + '}';
  }
  return pyDumps(value);
}

function list(r: Records, namespace: string): unknown[] {
  const found = r.all(namespace);
  if (namespace === 'course') found.set('schema', OLD_SCHEMA);
  return [...found.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
}

export function fingerprint(r: Records): string {
  const state: Doc = {};
  for (const name of STATE_NAMESPACES) state[name] = list(r, name);
  return createHash('sha256').update(sortedDumps(state)).digest('hex');
}

/** The learner's small model, else their teacher model, else the default auxiliary model. */
function handoffModel(): string {
  return smallModel(teacherModels() ?? {}) || FALLBACK_MODEL;
}

function capture(r: Records, plan: Plan, spec: Doc): Doc {
  const messages = (spec.interaction_ids as string[]).map((id) => r.interaction(id));
  if (messages.some((m) => m === null)) throw new OperationError('invalid_reference', 'Unknown interaction');
  const focused = truthy(get(spec, 'concept_id')) ? context(r, plan, { concept_id: spec.concept_id }) : null;
  return { fingerprint: fingerprint(r), interactions: messages, context: focused };
}

const job = (r: Records, id: string) => r.record<Doc>('background_jobs', id);

function enqueue(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const identifier = requireText(request, 'id');
  const ids = get(request, 'interaction_ids');
  if (!Array.isArray(ids) || !ids.length || ids.some((i) => typeof i !== 'string') || new Set(ids).size !== ids.length)
    throw new OperationError('invalid_request', 'interaction_ids must be unique nonempty message IDs');
  const spec = { interaction_ids: ids, concept_id: get(request, 'concept_id', null) };
  const previous = job(r, identifier);
  if (truthy(previous)) {
    if (!pyEq(previous!.spec, spec)) throw new OperationError('id_conflict', identifier);
    return { job: previous };
  }
  const fresh = { id: identifier, spec, snapshot: capture(r, ctx.plan, spec), status: 'queued', attempt_ids: [] };
  r.putRecord('background_jobs', identifier, fresh);
  return { job: fresh };
}

function getJob(r: Records, request: Doc): Doc {
  const found = job(r, requireText(request, 'id'));
  if (found === null) throw new OperationError('unknown_job', pyStr(request.id));
  return found;
}

function mutate(ctx: OpContext, request: Doc): unknown {
  const r = ctx.records;
  const requestId = requireText(request, 'request_id');
  const previous = r.record<Doc>('background_receipts', requestId);
  if (truthy(previous)) {
    if (!pyEq(previous!.request, request)) throw new OperationError('id_conflict', requestId);
    return previous!.result;
  }
  const current = getJob(r, request);
  const op = request.op;
  let result: Doc;
  if (op === 'background.pause') {
    if (current.status === 'accepted' || current.status === 'rejected') throw new OperationError('invalid_transition', 'Final jobs cannot be paused');
    Object.assign(current, { status: 'paused', reason: requireText(request, 'reason') });
    result = { job: current };
  } else if (op === 'background.retry') {
    if (!['paused', 'stale', 'rejected'].includes(current.status as string)) throw new OperationError('invalid_transition', 'Pause or finish a failed attempt before retry');
    Object.assign(current, { status: 'queued', snapshot: capture(r, ctx.plan, current.spec as Doc) });
    delete current.candidate;
    delete current.attempt_id;
    result = { job: current };
  } else if (op === 'background.claim') {
    if (current.status !== 'queued') throw new OperationError('invalid_transition', 'Only queued jobs can be claimed');
    const attempt = requireText(request, 'attempt_id');
    if ((current.attempt_ids as string[]).includes(attempt)) throw new OperationError('id_conflict', 'Use a new attempt ID after retry');
    Object.assign(current, { status: 'running', attempt_id: attempt });
    (current.attempt_ids as string[]).push(attempt);
    result = { job: current, handoff: { model: handoffModel(), ...(current.snapshot as Doc) }, model_call_performed: false };
  } else if (op === 'background.submit') {
    if (current.status !== 'running' || !pyEq(get(request, 'attempt_id', null), get(current, 'attempt_id', null)))
      throw new OperationError('invalid_transition', 'Result must match the current running attempt');
    const notes = get(request, 'notes');
    if (!Array.isArray(notes) || !notes.length) throw new OperationError('invalid_request', 'notes must be a nonempty list');
    const allowedIds = new Set((current.spec as Doc).interaction_ids as string[]);
    const snapshotContext = (current.snapshot as Doc).context;
    const allowedRefs = get(truthy(snapshotContext) ? (snapshotContext as Doc) : {}, 'sources', []) as Doc[];
    for (const note of notes) {
      if (!isDoc(note) || Object.keys(note).some((k) => !['text', 'interaction_ids', 'source_refs'].includes(k)))
        throw new OperationError('invalid_request', 'Only text and provenance fields are accepted');
      requireText(note, 'text');
      const ids = get(note, 'interaction_ids');
      if (!Array.isArray(ids) || !ids.length || ids.some((i) => typeof i !== 'string' || !allowedIds.has(i)))
        throw new OperationError('invalid_reference', 'Notes must cite handed-off interaction IDs');
      const refs = get(note, 'source_refs', []);
      if (!Array.isArray(refs)) throw new OperationError('invalid_reference', 'source_refs must be a list');
      for (const ref of refs) {
        sourceUnit(r, ref);
        if (!allowedRefs.some((allowed) => ['source_id', 'revision', 'unit_id'].every((k) => pyEq(ref[k], allowed[k]))))
          throw new OperationError('invalid_reference', 'Notes may cite only handed-off source units');
      }
    }
    Object.assign(current, { status: fingerprint(r) === (current.snapshot as Doc).fingerprint ? 'candidate' : 'stale', candidate: notes });
    result = { job: current };
  } else if (op === 'background.review') {
    if (current.status !== 'candidate') throw new OperationError('invalid_transition', 'Review requires a candidate');
    const decision = get(request, 'decision');
    if (decision !== 'accept' && decision !== 'reject') throw new OperationError('invalid_request', 'decision must be accept or reject');
    current.review_reason = requireText(request, 'reason');
    current.status = decision === 'accept' ? 'accepted' : 'rejected';
    const snapshot = current.snapshot as Doc;
    if (fingerprint(r) !== snapshot.fingerprint) current.status = 'stale';
    if (current.status === 'accepted') r.putRecord('derived_notes', current.id as string, { id: current.id, notes: current.candidate, fingerprint: snapshot.fingerprint });
    result = { job: current };
  } else {
    throw new OperationError('unknown_operation', pyStr(op));
  }
  r.putRecord('background_jobs', current.id as string, current);
  r.putRecord('background_receipts', requestId, { request, result });
  return result;
}

function view(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  if (truthy(get(request, 'id'))) return { job: getJob(r, request) };
  const current = fingerprint(r);
  return {
    jobs: r.records<Doc>('background_jobs'),
    notes: r.records<Doc>('derived_notes').map((note) => ({ ...note, stale: note.fingerprint !== current })),
  };
}

export const OPERATIONS: Operations = {
  'background.enqueue': { run: enqueue },
  'background.view': { run: view, read: true },
  ...Object.fromEntries(['background.pause', 'background.retry', 'background.claim', 'background.submit', 'background.review'].map((name) => [name, { run: mutate }])),
};
