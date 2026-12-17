// Course changes the teacher suggests making in Studio (throughline/course_changes.py, ADR 0016).
//
// A lesson or side-question reply carries at most one suggestion; the learner opens it in Studio with the request filled
// in, or dismisses it. One is open at a time: a new suggestion supersedes any still open. The teacher is shown earlier
// suggestions, so it does not repeat them.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import { validateConcept } from '../course/operations';
import { pyLen, pyStrip } from '../course/pystr';
import { get, now, pyStr, requireText, truthy } from './python';
import type { OpContext, Operations } from './registry';

const MAX_TEXT = 300;
const RESOLVED = ['dismissed', 'opened'];
const RECENT = 10; // earlier suggestions the teacher is shown

function all(r: Records): Doc[] {
  return r
    .list<Doc>('course_change')
    .map((c, i) => [c, i] as const)
    .sort(([a, i], [b, j]) => (a.created_at as number) - (b.created_at as number) || i - j)
    .map(([c]) => c);
}

/** Record the suggestion a reply carried; the same turn completing again records nothing new. */
function suggest(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const turnId = requireText(request, 'turn_id');
  const conceptId = requireText(request, 'concept_id');
  validateConcept(ctx.plan, conceptId);
  const text = pyStrip(requireText(request, 'request'));
  if (pyLen(text) > MAX_TEXT) throw new OperationError('invalid_request', `request must be at most ${MAX_TEXT} characters`);
  const known = r.all('course_change').get(turnId) as Doc | undefined;
  if (truthy(known)) return { change: known };
  const t = now();
  for (const change of all(r)) if (change.status === 'suggested') r.put('course_change', change.id as string, { ...change, status: 'superseded', updated_at: t });
  const change = { id: turnId, concept_id: conceptId, request: text, status: 'suggested', created_at: t, updated_at: t };
  return { change: r.put('course_change', turnId, change) };
}

/** The learner opened the suggestion in Studio or dismissed it; either way it is no longer shown. */
function resolve(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const change = r.all('course_change').get(requireText(request, 'id')) as Doc | undefined;
  if (!truthy(change)) throw new OperationError('unknown_course_change', pyStr(get(request, 'id', null)));
  const status = get(request, 'status');
  if (!RESOLVED.includes(status as string)) throw new OperationError('invalid_request', 'status must be one of ' + RESOLVED.join(', '));
  return { change: r.put('course_change', change!.id as string, { ...change, status, updated_at: now() }) };
}

/** The open suggestion, if any; a course saved before suggestions existed has none. */
function listing(ctx: OpContext): Doc {
  return { changes: all(ctx.records).filter((c) => c.status === 'suggested') };
}

/** Earlier suggestions with what became of them, for the teacher's context. */
function history(ctx: OpContext): Doc {
  return { changes: all(ctx.records).slice(-RECENT).map((c) => ({ request: c.request, status: c.status })) };
}

export const OPERATIONS: Operations = {
  'course_change.suggest': { run: suggest },
  'course_change.resolve': { run: resolve },
  'course_change.list': { run: listing, read: true },
  'course_change.history': { run: history, read: true },
};
