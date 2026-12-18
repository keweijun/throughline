// Turn delivery state (throughline/streaming.py): every stream operation. A turn's frozen prompt snapshot is kept apart
// from it (Records.turnWithSnapshots / saveTurn), and partial text never becomes teaching evidence. stream.start,
// stream.events, pause and recover are the shared functions the turn engine calls (core/course/operations.ts).

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import * as ops from '../course/operations';
import { validateLanguage } from './preferences';
import type { Operations } from './registry';

const requireText = ops.requireText;

function turnOrFail(r: Records, id: string): Doc {
  const turn = r.turnWithSnapshots(id);
  if (!turn) throw new OperationError('unknown_turn', id);
  return turn;
}

/** stream.resume: an incomplete turn regenerated as a new attempt, once per request id. */
export function streamResume(r: Records, request: Doc): { turn: Doc; created: boolean } {
  const turn = turnOrFail(r, requireText(request, 'id'));
  const requestId = requireText(request, 'request_id');
  const requests = (turn.resume_requests as string[] | undefined) ?? [];
  if (requests.includes(requestId)) return { turn, created: false };
  if (!['paused', 'interrupted', 'failed'].includes(turn.status as string)) throw new OperationError('invalid_transition', 'Only incomplete turns can be regenerated');
  const language = validateLanguage('language' in request ? request.language : ops.language(r));
  const kept: Doc = {};
  for (const k of ['attempt', 'text', 'status', 'metrics', 'error', 'source_refs', 'prompt_snapshot', 'language']) kept[k] = k in turn ? turn[k] : null;
  (turn.attempts as Doc[]).push(kept);
  Object.assign(turn, { attempt: (turn.attempt as number) + 1, status: 'running', text: '', final_text: null, sequence: 0, started_at: ops.now(), metrics: {}, language });
  if (turn.prompt_snapshot !== undefined && turn.prompt_snapshot !== null) turn.prompt_snapshot = { ...(turn.prompt_snapshot as Doc), language };
  delete turn.error;
  requests.push(requestId);
  turn.resume_requests = requests;
  r.saveTurn(turn);
  return { turn, created: true };
}

const BRIEF_DROP = ['prompt_snapshot', 'resume_requests', 'attempts', 'text', 'final_text', 'metrics', 'source_refs', 'prompt'];

/** streaming.summarize: a turn without its frozen prompt snapshot. */
function summarize(turn: Doc): Doc {
  const summary: Doc = {};
  for (const [k, v] of Object.entries(turn)) if (k !== 'prompt_snapshot' && k !== 'resume_requests') summary[k] = v;
  summary.attempts = ((turn.attempts as Doc[] | undefined) ?? []).map((a) => ({ attempt: a.attempt ?? null, text: a.text ?? null, status: a.status ?? null }));
  summary.title = turn.title ?? null;
  return summary;
}

function brief(turn: Doc): Doc {
  return Object.fromEntries(Object.entries(turn).filter(([k]) => !BRIEF_DROP.includes(k)));
}

/** Every turn, as stored (without snapshots) or with them, oldest first; the sort is stable over key order, as Python's. */
function allTurns(r: Records, withSnapshots: boolean): Doc[] {
  const ids = r.db.all<{ id: string }>('SELECT id FROM turns ORDER BY id').map((t) => t.id);
  const turns = ids.map((id) => (withSnapshots ? r.turnWithSnapshots(id)! : r.turn(id)!));
  return turns.sort((a, b) => (a.started_at as number) - (b.started_at as number));
}

export const OPERATIONS: Operations = {
  'stream.start': { run: ({ records, plan }, q) => ops.streamStart(records, plan, q) },
  'stream.read': { read: true, run: ({ records }, q) => ({ turn: turnOrFail(records, requireText(q, 'id')) }) },
  'stream.event': { run: ({ records, plan }, q) => ops.streamEvents(records, plan, requireText(q, 'id'), q.attempt as number, [q]) },
  'stream.events': {
    run: ({ records, plan }, q) => {
      if (!Array.isArray(q.events) || !q.events.every((e: unknown) => typeof e === 'object' && e !== null && !Array.isArray(e)))
        throw new OperationError('invalid_request', 'events must be an array of event objects');
      return ops.streamEvents(records, plan, requireText(q, 'id'), q.attempt as number, q.events as Doc[]);
    },
  },
  'stream.list': { read: true, run: ({ records }) => ({ turns: allTurns(records, true) }) },
  'stream.summaries': { read: true, run: ({ records }, q) => ({ turns: allTurns(records, false).map(q.brief === true ? brief : summarize) }) },
  'stream.pause': { run: ({ records }, q) => ({ turn: ops.streamPause(records, requireText(q, 'id')) }) },
  'stream.resume': { run: ({ records }, q) => streamResume(records, q) },
  'stream.recover': { run: ({ records }) => ({ recovered: ops.streamRecover(records) }) },
};
