// Background preparation of the next section (throughline/preparation.py): version-bound material, never learning or
// interaction evidence. A job's snapshot and material are kept apart from it (preparation_payloads).

import { createHash } from 'node:crypto';
import type { Doc } from '../db/record';
import { pyDumps } from '../db/record';
import { OperationError, type Records } from '../course/records';
import * as ops from '../course/operations';
import type { Operations } from './registry';

const requireText = ops.requireText;
const PAYLOAD = ['snapshot', 'content'];

/** json.dumps(value, sort_keys=True, ensure_ascii=False). */
function sortedDumps(value: unknown): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort);
    if (typeof v !== 'object' || v === null) return v;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Doc)[k])]));
  };
  return pyDumps(sort(value));
}

export function capture(r: Records, plan: ops.Plan, conceptId: string): Doc {
  const context = ops.context(r, plan, conceptId);
  delete context.position;
  const language = ops.language(r);
  // Only what this section's preparation depends on: its own context, the learner profile and the teaching language.
  const data = { context, profile: r.setting('profile'), language };
  return { fingerprint: createHash('sha256').update(sortedDumps(data)).digest('hex'), context, language };
}

/** The section to prepare: the next one on the route, once a lesson has started in the current one, and only while it
 * has no lesson of its own. */
export function target(r: Records, plan: ops.Plan): string | null {
  const current = (r.setting<Doc>('position') ?? {}).concept_id as string | undefined;
  if (!current) return null;
  const taught = new Set(r.briefTurns().filter((t) => t.channel === 'mainline' && !t.chapter_id).map((t) => t.concept_id));
  if (!taught.has(current)) return null;
  const upcoming = ops.context(r, plan, current).next_concept_id as string | null;
  return upcoming !== null && !taught.has(upcoming) ? upcoming : null;
}

function stored(r: Records, id: string): Doc | null {
  return (r.all('preparation_jobs').get(id) as Doc | undefined) ?? null;
}

/** preparation.save: a job read with its payload stores that too. */
function save(r: Records, job: Doc): void {
  const slim: Doc = Object.fromEntries(Object.entries(job).filter(([k]) => !PAYLOAD.includes(k)));
  if ('snapshot' in job) Object.assign(slim, { fingerprint: (job.snapshot as Doc).fingerprint, language: (job.snapshot as Doc).language ?? 'en' });
  if (PAYLOAD.some((k) => k in job)) r.put('preparation_payloads', job.id as string, { id: job.id, ...Object.fromEntries(PAYLOAD.filter((k) => k in job).map((k) => [k, job[k]])) });
  r.put('preparation_jobs', job.id as string, slim);
}

function withPayload(r: Records, job: Doc): Doc {
  const payload = r.payload(job.id as string);
  if (payload) for (const k of PAYLOAD) if (k in payload) job[k] = payload[k];
  return job;
}

function load(r: Records, id: string): Doc | null {
  const job = stored(r, id);
  return job ? withPayload(r, job) : null;
}

function brief(job: Doc): Doc {
  return Object.fromEntries(Object.entries(job).filter(([k]) => ![...PAYLOAD, 'fingerprint'].includes(k)));
}

const byCreated = (jobs: Doc[]) => jobs.sort((a, b) => ((a.created_at as number) || 0) - ((b.created_at as number) || 0));

export function reconcile(r: Records, plan: ops.Plan, request: Doc): Doc {
  const current = (r.setting<Doc>('position') ?? {}).concept_id;
  const upcoming = target(r, plan);
  for (const job of r.list<Doc>('preparation_jobs')) {
    if (!['running', 'ready'].includes(job.status as string)) continue;
    let change: Doc | null = null;
    const turn = job.status === 'running' ? r.turn(job.id as string) : null;
    // A job whose turn finished is ready, even if the learner moved before this noticed it.
    const finished = !!turn && turn.status === 'completed';
    if (job.concept_id !== current && job.concept_id !== upcoming && ((job.status === 'running' && !finished) || 'used_by' in job))
      change = { status: 'stale', reason: 'The learner moved to another section', content: null };
    else if (capture(r, plan, job.concept_id as string).fingerprint !== (job.fingerprint ?? null))
      change = { status: 'stale', reason: 'Route, sources, or teaching language changed; the main teacher will prepare independently', content: null };
    else if (finished) change = { status: 'ready', content: turn!.final_text };
    else if (turn && ['failed', 'interrupted', 'paused'].includes(turn.status as string))
      change = { status: turn.status === 'paused' ? 'deferred' : 'failed', reason: 'error' in turn ? turn.error : 'Foreground learning takes priority' };
    // Unchanged jobs are not rewritten, so idle polling writes nothing to the course.
    if (change) {
      const updated = { ...load(r, job.id as string)!, ...change };
      if (updated.content === null || updated.content === undefined) delete updated.content;
      save(r, updated);
    }
  }
  const jobs = request.brief === true ? r.list<Doc>('preparation_jobs').map(brief) : r.list<Doc>('preparation_jobs').map((j) => withPayload(r, j));
  return { jobs: byCreated(jobs) };
}

export function enqueue(r: Records, plan: ops.Plan, request: Doc): Doc {
  const id = requireText(request, 'id');
  const old = load(r, id);
  if (old) return { job: old, created: false };
  const jobs = reconcile(r, plan, {}).jobs as Doc[];
  const cid = target(r, plan);
  if (!cid) throw new OperationError('no_next_section', 'No next section to prepare');
  if (jobs.some((j) => j.status === 'running')) throw new OperationError('preparation_busy', 'Only one preparation may run');
  const snapshot = capture(r, plan, cid);
  const ready = jobs.find((j) => j.concept_id === cid && j.status === 'ready');
  if (ready) return { job: ready, created: false };
  const job = { id, concept_id: cid, snapshot, status: 'running', created_at: ops.now() };
  save(r, job);
  return { job, created: true };
}

export function view(r: Records, plan: ops.Plan, request: Doc): Doc {
  const jobs = reconcile(r, plan, { brief: request.brief === true }).jobs as Doc[];
  const cid = request.concept_id;
  const ready = [...jobs].reverse().find((j) => j.concept_id === cid && j.status === 'ready') ?? null;
  return { jobs, next_concept_id: target(r, plan), ready };
}

export function use(r: Records, request: Doc): Doc {
  const job = stored(r, requireText(request, 'id'));
  if (!job) throw new OperationError('unknown_preparation', request.id as string);
  if (!('used_by' in job)) save(r, { ...job, used_by: requireText(request, 'turn_id'), used_at: ops.now() });
  return { job: brief(stored(r, job.id as string)!) };
}

export function recover(r: Records, plan: ops.Plan): Doc {
  for (const job of r.list<Doc>('preparation_jobs').filter((j) => j.status === 'running')) {
    if (!r.turn(job.id as string)) save(r, { ...job, status: 'failed', reason: 'Preparation startup interrupted; the main teacher will prepare independently' });
  }
  return reconcile(r, plan, {});
}

export const OPERATIONS: Operations = {
  'preparation.use': { run: ({ records }, q) => use(records, q) },
  'preparation.recover': { run: ({ records, plan }) => recover(records, plan) },
  'preparation.enqueue': { run: ({ records, plan }, q) => enqueue(records, plan, q) },
  'preparation.reconcile': { run: ({ records, plan }, q) => reconcile(records, plan, q) },
  'preparation.view': { run: ({ records, plan }, q) => view(records, plan, q) },
};
