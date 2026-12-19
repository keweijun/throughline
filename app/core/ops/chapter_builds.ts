// Building an outlined chapter in the app (throughline/chapter_builds.py, ADR 0004): one record per chapter.
//
// A record is `queued` (waiting for the learner's own requests to finish), `building` (a read-only build turn runs),
// `failed` or `done`. A `building` record whose turn no longer runs reads as `interrupted` (or `failed` when the model
// failed); a chapter that got built some other way reads as `done`. The chapter itself is saved through
// `curriculum.chapter.save`, so the usual validation applies.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import { chapterSave, view } from './curriculum';
import { get, now, pyStr, truthy } from './python';
import { pyStrip } from '../course/pystr';
import type { OpContext, Operations } from './registry';

const NAMESPACE = 'chapter_builds';
const ACTIVE = ['queued', 'building'];
const MAX_ATTEMPTS = 2; // the first build and one retry carrying the validation error
const INTERRUPTED = 'The learning server stopped during the build; build the chapter again';

const chapters = (r: Records) => view(r).chapters as Doc[];

const built = (r: Records, chapterId: unknown) => chapters(r).some((c) => c.id === chapterId && truthy(c.concept_ids));

/** The record as the app shows it, reading the build turn's current status. */
function derive(r: Records, stored: Doc): Doc {
  const record = { ...stored };
  if (ACTIVE.includes(record.status as string) && built(r, record.chapter_id)) return { ...record, status: 'done', discarded: true };
  if (record.status === 'building') {
    const turnId = get(record, 'turn_id');
    const turn = r.db.get<{ status: string; error: string | null }>('SELECT status, error FROM turns WHERE id = ?', truthy(turnId) ? (turnId as string) : '');
    if (turn === null || turn.status === 'paused' || turn.status === 'interrupted') return { ...record, status: 'interrupted', error: INTERRUPTED };
    if (turn.status === 'failed') return { ...record, status: 'failed', error: turn.error || 'The build turn failed' };
  }
  return record;
}

function listing(r: Records): Doc {
  const records = r.list<Doc>(NAMESPACE).map((record, i) => [record, i] as const);
  const at = (d: Doc) => get(d, 'requested_at', 0) as number;
  records.sort(([a, i], [b, j]) => at(a) - at(b) || i - j);
  return { builds: records.map(([record]) => derive(r, record)) };
}

function record(r: Records, chapterId: unknown): Doc {
  const found = typeof chapterId === 'string' ? r.all(NAMESPACE).get(chapterId) : undefined;
  if (found === undefined) throw new OperationError('unknown_build', pyStr(chapterId ?? null));
  return found as Doc;
}

/** Ask for a chapter to be built. Repeating the request while it is queued or building changes nothing. */
function ask(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const chapterId = get(request, 'chapter_id', null);
  const chapter = chapters(r).find((c) => c.id === chapterId);
  if (!chapter || truthy(chapter.concept_ids)) throw new OperationError('not_buildable', 'Only an outlined chapter that is not built yet can be built');
  if (!truthy(view(r).route)) throw new OperationError('not_buildable', 'Build the first chapter in Codex; the app builds later chapters');
  const trigger = get(request, 'trigger', 'learner');
  if (trigger !== 'learner' && trigger !== 'auto') throw new OperationError('invalid_request', 'trigger must be learner or auto');
  for (const other of listing(r).builds as Doc[]) {
    if (ACTIVE.includes(other.status as string)) {
      if (other.chapter_id === chapterId) return { build: other, created: false };
      throw new OperationError('build_busy', 'Another chapter is being built; build this one when it is ready');
    }
  }
  const existing = r.all(NAMESPACE).get(chapterId as string) as Doc | undefined;
  // The app builds a chapter by itself once; after a failure or interruption the learner decides.
  if (trigger === 'auto' && truthy(existing)) return { build: derive(r, existing!), created: false };
  const fresh = { chapter_id: chapterId, status: 'queued', trigger, requested_at: now(), attempt: 0 };
  r.put(NAMESPACE, chapterId as string, fresh);
  return { build: fresh, created: true };
}

/** Record the turn that builds a queued chapter, before the host starts it. */
function begin(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const found = record(r, get(request, 'chapter_id', null));
  if (derive(r, found).status !== 'queued') throw new OperationError('invalid_transition', 'Only a queued build can begin');
  if (typeof request.turn_id !== 'string' || !request.turn_id) throw new OperationError('invalid_request', 'turn_id must be a nonempty string');
  Object.assign(found, { status: 'building', turn_id: request.turn_id, attempt: (found.attempt as number) + 1, started_at: now() });
  r.put(NAMESPACE, found.chapter_id as string, found);
  return { build: found };
}

function current(r: Records, request: Doc): Doc {
  const found = record(r, get(request, 'chapter_id', null));
  if (found.status !== 'building' || get(found, 'turn_id', null) !== get(request, 'turn_id', null))
    throw new OperationError('stale_build', 'This build turn is no longer the current one');
  return found;
}

/** Save the built chapter, unless it was built some other way meanwhile; one transaction either way. */
function complete(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const found = current(r, request);
  if (built(r, found.chapter_id)) {
    Object.assign(found, { status: 'done', discarded: true, finished_at: now() });
    r.put(NAMESPACE, found.chapter_id as string, found);
    return { build: found, discarded: true };
  }
  const save: Doc = { chapter_id: found.chapter_id, concepts: get(request, 'concepts', null), coverage: get(request, 'coverage', []) };
  if (typeof request.summary === 'string' && pyStrip(request.summary)) save.summary = pyStrip(request.summary);
  const model = chapterSave(r, save);
  Object.assign(found, { status: 'done', finished_at: now() });
  delete found.retry;
  delete found.error;
  r.put(NAMESPACE, found.chapter_id as string, found);
  return { build: found, discarded: false, chapter: (model.chapters as Doc[]).find((c) => c.id === found.chapter_id) };
}

/** The reply could not be saved: queue one retry carrying the error, or record the failure. */
function reject(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const found = current(r, request);
  const error = truthy(request.error) ? pyStr(request.error) : 'The build reply was rejected';
  if ((found.attempt as number) < MAX_ATTEMPTS) {
    Object.assign(found, { status: 'queued', retry: { reply: truthy(request.reply) ? pyStr(request.reply) : '', error } });
  } else {
    Object.assign(found, { status: 'failed', error, finished_at: now() });
    delete found.retry;
  }
  r.put(NAMESPACE, found.chapter_id as string, found);
  return { build: found };
}

export const OPERATIONS: Operations = {
  'chapter_build.list': { run: (ctx) => listing(ctx.records), read: true },
  'chapter_build.request': { run: ask },
  'chapter_build.begin': { run: begin },
  'chapter_build.complete': { run: complete },
  'chapter_build.reject': { run: reject },
};
