// Evidence records (throughline/evidence.py): provenance for what the learner showed; the teacher supplies judgments.
// Never written from annotations or memory.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import * as ops from '../course/operations';
import { pyEqual, pyStrip } from '../course/pystr';
import type { Operations } from './registry';

export const PART_STATUSES = ['correct', 'partly_correct', 'not_yet', 'not_attempted'];

function required(request: Doc, key: string): string {
  const value = request[key];
  if (typeof value !== 'string' || !pyStrip(value)) throw new OperationError('invalid_evidence', key + ' must be nonempty text');
  return value;
}

function concept(plan: ops.Plan, request: Doc): string {
  const cid = required(request, 'concept_id');
  if (!plan.concepts.some((c) => c.id === cid)) throw new OperationError('invalid_reference', 'Unknown concept');
  return cid;
}

function interaction(r: Records, id: string, role: string, cid: string): Doc {
  const item = r.interaction(id);
  if (!item || item.role !== role || ![null, undefined, cid].includes(item.concept_id as string)) throw new OperationError('invalid_evidence', 'Interaction must match role and concept');
  return item;
}

const evidenceOf = (r: Records, id: string) => (r.all('evidence').get(id) as Doc | undefined) ?? null;
const sequenceOf = (r: Records, id: unknown) => (r.interaction(id as string) as Doc).sequence as number;

/** evidence.immutable: a record id keeps its first content. */
function immutable(r: Records, namespace: string, item: Doc): Doc {
  const old = namespace === 'evidence' ? evidenceOf(r, item.id as string) : r.record<Doc>(namespace, item.id as string);
  if (old && !pyEqual(old, item)) throw new OperationError('id_conflict', 'Record ID already has different content');
  if (old) return old;
  if (namespace === 'evidence') return r.put(namespace, item.id as string, item);
  return r.putRecord(namespace, item.id as string, item);
}

export function record(r: Records, plan: ops.Plan, request: Doc): Doc {
  const cid = concept(plan, request);
  const kind = request.kind;
  if (!['taught', 'self_report', 'hint', 'demonstrated'].includes(kind as string)) throw new OperationError('invalid_evidence', 'Unknown evidence kind');
  const iid = required(request, 'interaction_id');
  interaction(r, iid, kind === 'self_report' ? 'user' : 'assistant', cid);
  const item: Doc = { id: required(request, 'id'), concept_id: cid, kind, interaction_id: iid };
  if (kind === 'hint' || kind === 'demonstrated') {
    for (const key of ['session_id', 'exercise_id']) item[key] = required(request, key);
    item.level = kind === 'hint' ? required(request, 'level') : 'complete_solution';
    if (!evidenceOf(r, item.id as string)) {
      for (const assessment of r.list<Doc>('evidence')) {
        if (assessment.session_id === item.session_id && assessment.exercise_id === item.exercise_id && assessment.concept_id === cid && 'answer_id' in assessment)
          if (sequenceOf(r, iid) <= sequenceOf(r, assessment.answer_id)) throw new OperationError('invalid_evidence', 'Record assistance before assessing its answer');
      }
    }
  }
  const previous = evidenceOf(r, item.id as string);
  if (previous === null || 'source_refs' in previous) item.source_refs = (r.interaction(iid) as Doc).source_refs ?? [];
  return { evidence: immutable(r, 'evidence', item) };
}

export function view(r: Records, plan: ops.Plan, request: Doc): Doc {
  const cid = concept(plan, request);
  const history = r.list<Doc>('evidence').filter((e) => e.concept_id === cid);
  const kinds = new Set(history.map((e) => e.kind as string));
  const status = kinds.has('retest_passed')
    ? 'retest_passed'
    : kinds.has('independent')
      ? 'independent'
      : kinds.has('hinted')
        ? 'hinted'
        : kinds.has('self_report')
          ? 'self_reported'
          : kinds.has('taught') || kinds.has('demonstrated')
            ? 'taught'
            : 'unverified';
  let latest: Doc | null = null;
  for (const e of history.filter((x) => 'assessment_id' in x)) if (!latest || sequenceOf(r, e.assessment_id) > sequenceOf(r, latest.assessment_id)) latest = e;
  return { concept_id: cid, latest_assessment: latest, status, history, independently_verified: kinds.has('independent') || kinds.has('retest_passed') };
}

export function assess(r: Records, plan: ops.Plan, request: Doc): Doc {
  const cid = concept(plan, request);
  const item: Doc = {};
  for (const key of ['id', 'session_id', 'exercise_id', 'answer_id', 'assessment_id', 'outcome']) item[key] = required(request, key);
  if (!['passed', 'needs_work'].includes(item.outcome as string)) throw new OperationError('invalid_evidence', 'Outcome must be passed or needs_work');
  if ('parts' in request) {
    const parts = request.parts;
    if (!Array.isArray(parts) || !parts.length || parts.some((p) => !PART_STATUSES.includes(p as string)))
      throw new OperationError('invalid_evidence', 'parts must list a status for each part: ' + PART_STATUSES.join(', '));
    if ((item.outcome === 'passed') !== parts.every((p) => p === 'correct')) throw new OperationError('invalid_evidence', 'Outcome is passed exactly when every part is correct');
    item.parts = [...parts];
  }
  const answer = interaction(r, item.answer_id as string, 'user', cid);
  const assessment = interaction(r, item.assessment_id as string, 'assistant', cid);
  if ((assessment.sequence as number) <= (answer.sequence as number)) throw new OperationError('invalid_evidence', 'Assessment must follow the answer');
  const hints = r
    .list<Doc>('evidence')
    .filter(
      (e) =>
        e.concept_id === cid &&
        e.session_id === item.session_id &&
        e.exercise_id === item.exercise_id &&
        ['hint', 'demonstrated'].includes(e.kind as string) &&
        sequenceOf(r, e.interaction_id) <= (answer.sequence as number),
    );
  Object.assign(item, { concept_id: cid, hint_ids: hints.map((e) => e.id), kind: hints.length ? 'hinted' : 'independent' });
  if (item.outcome !== 'passed') item.kind = 'needs_work';
  if (r.list<Doc>('evidence').some((e) => e.answer_id === item.answer_id && e.id !== item.id)) throw new OperationError('invalid_evidence', 'Answer has already been assessed');
  if (request.retest_of) {
    item.retest_of = required(request, 'retest_of');
    const prior = evidenceOf(r, item.retest_of as string);
    if (!prior || prior.concept_id !== cid || !['independent', 'retest_passed'].includes(prior.kind as string) || prior.session_id === item.session_id)
      throw new OperationError('invalid_evidence', 'Retest requires an independent pass in another session');
    if ((answer.sequence as number) <= (interaction(r, prior.assessment_id as string, 'assistant', cid).sequence as number))
      throw new OperationError('invalid_evidence', 'Retest answer must follow prior assessment');
    if (item.kind === 'independent') item.kind = 'retest_passed';
  }
  const existing = evidenceOf(r, item.id as string);
  // When the assessment was made, for the review schedule (ADR 0008); a replay keeps the original time.
  if (existing === null) item.assessed_at = ops.now();
  else if ('assessed_at' in existing) item.assessed_at = existing.assessed_at;
  if (existing === null || 'answer_source_refs' in existing) {
    item.answer_source_refs = answer.source_refs ?? [];
    item.assessment_source_refs = assessment.source_refs ?? [];
  }
  return { evidence: immutable(r, 'evidence', item) };
}

function defer(r: Records, plan: ops.Plan, request: Doc): Doc {
  const item: Doc = { id: required(request, 'id'), concept_id: concept(plan, request), reason: required(request, 'reason') };
  for (const field of ['target_concept_id', 'section_id']) if (field in request) item[field] = required(request, field);
  if ('target_concept_id' in item) concept(plan, { concept_id: item.target_concept_id });
  if (!('target_concept_id' in item || 'section_id' in item)) throw new OperationError('invalid_evidence', 'Defer needs a target concept or recap section');
  return { deferred: immutable(r, 'evidence_deferred', item) };
}

function review(r: Records, plan: ops.Plan, request: Doc): Doc {
  const cid = concept(plan, request);
  const resolutions = r.records<Doc>('evidence_resolutions');
  const resolved = new Set(resolutions.map((x) => x.deferred_id));
  const deferred = r.records<Doc>('evidence_deferred');
  const due = deferred.filter(
    (item) =>
      !resolved.has(item.id) &&
      (item.target_concept_id === cid || (request.recap === true && request.section_id && item.section_id === request.section_id)),
  );
  return {
    evidence: view(r, plan, request),
    due,
    deferred_history: deferred,
    resolutions,
    quiz_required: false,
    practice_policy: 'concentrated_at_section_end; minimal_hint_first; full_solution_on_request',
  };
}

function resolve(r: Records, request: Doc): Doc {
  const item: Doc = {};
  for (const k of ['id', 'deferred_id', 'interaction_id']) item[k] = required(request, k);
  const deferred = r.record<Doc>('evidence_deferred', item.deferred_id as string);
  if (!deferred) throw new OperationError('invalid_reference', 'Unknown deferred item');
  const confirmation = r.interaction(item.interaction_id as string);
  const allowed = [null, undefined, deferred.concept_id, deferred.target_concept_id];
  if (!confirmation || confirmation.role !== 'user' || !allowed.includes(confirmation.concept_id as string))
    throw new OperationError('invalid_evidence', 'Confirmation must be a learner message at the deferred concept or scheduled target');
  return { resolution: immutable(r, 'evidence_resolutions', item) };
}

function unresolved(r: Records): Doc {
  const resolved = new Set(r.records<Doc>('evidence_resolutions').map((x) => x.deferred_id));
  return { deferred: r.records<Doc>('evidence_deferred').filter((item) => !resolved.has(item.id)) };
}

export const OPERATIONS: Operations = {
  'evidence.record': { run: ({ records, plan }, q) => record(records, plan, q) },
  'evidence.view': { read: true, run: ({ records, plan }, q) => view(records, plan, q) },
  'evidence.assess': { run: ({ records, plan }, q) => assess(records, plan, q) },
  'evidence.defer': { run: ({ records, plan }, q) => defer(records, plan, q) },
  'evidence.review': { run: ({ records, plan }, q) => review(records, plan, q) },
  'evidence.resolve': { run: ({ records }, q) => resolve(records, q) },
  'evidence.unresolved': { read: true, run: ({ records }) => unresolved(records) },
};
