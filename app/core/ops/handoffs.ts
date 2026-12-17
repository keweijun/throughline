// Hand-offs to Studio (throughline/handoffs.py, issue #229): a request a fast view cannot serve, sent to Studio as a new
// chat with the context of where it was asked. The course keeps each one, so the card that sent it can say Studio is
// working and, once done, link to the chat.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import { pyLen, pyStrip } from '../course/pystr';
import { get, isDoc, now, requireText, truthy } from './python';
import type { OpContext, Operations } from './registry';

const HANDOFFS = 'studio_handoffs';
const PLACES = ['drill', 'review', 'chapter', 'source', 'section', 'intro'];
const MAX_LABEL = 120;
const MAX_REQUEST = 4000;

function text(request: Doc, key: string, limit: number): string {
  const value = get(request, key);
  if (typeof value !== 'string' || !pyStrip(value) || pyLen(pyStrip(value)) > limit)
    throw new OperationError('invalid_request', `${key} is text of at most ${limit} characters`);
  return pyStrip(value);
}

const stored = (r: Records, id: string) => r.all(HANDOFFS).get(id) as Doc | undefined;

/** A hand-off just sent: where it was asked (`place`, {kind, and the ids that kind names}), what Studio will do
 * (`label`), the request sent and the Studio chat it started. Saving the same id again keeps the first. */
function save(ctx: OpContext, request: Doc): Doc {
  const r = ctx.records;
  const identifier = requireText(request, 'id');
  const previous = stored(r, identifier);
  if (truthy(previous) && truthy(get(previous!, 'thread_id'))) return { handoff: previous };
  const place = get(request, 'place');
  if (!isDoc(place) || !PLACES.includes(get(place, 'kind') as string) || !Object.values(place).every((v) => typeof v === 'string'))
    throw new OperationError('invalid_request', 'place is {kind, ...ids}, kind one of ' + PLACES.join(', '));
  const value: Doc = {
    id: identifier,
    place,
    label: text(request, 'label', MAX_LABEL),
    request: text(request, 'request', MAX_REQUEST),
    thread_id: requireText(request, 'thread_id'),
    created_at: now(),
  };
  // Studio may finish before the app has recorded the hand-off it answers: keep what it made.
  if (truthy(previous) && truthy(get(previous!, 'result'))) value.result = previous!.result;
  return { handoff: r.put(HANDOFFS, identifier, value) };
}

/** What Studio made for a hand-off (`handoffId`, given by an operation Codex calls), so its card can link to it. An
 * unknown id is kept too, for a hand-off the app records a moment later; a missing one records nothing. */
export function recordResult(r: Records, handoffId: unknown, result: Doc): void {
  if (handoffId === null || handoffId === undefined) return;
  if (typeof handoffId !== 'string' || !pyStrip(handoffId) || pyLen(handoffId) > 200)
    throw new OperationError('invalid_request', 'handoff_id is the id the hand-off context names');
  const previous = stored(r, handoffId);
  const value: Doc = truthy(previous) ? previous! : { id: handoffId, created_at: now() };
  value.result = { ...result, at: now() };
  r.put(HANDOFFS, handoffId, value);
}

/** Hand-offs the app sent, oldest first; a result Studio recorded before its hand-off was is left out until then. */
function listing(ctx: OpContext): Doc {
  const sent = ctx.records
    .list<Doc>(HANDOFFS)
    .filter((h) => truthy(get(h, 'thread_id')))
    .map((h, i) => [h, i] as const);
  sent.sort(([a, i], [b, j]) => (a.created_at as number) - (b.created_at as number) || i - j);
  return { handoffs: sent.map(([h]) => h) };
}

export const OPERATIONS: Operations = {
  'handoff.save': { run: save },
  'handoff.list': { run: listing, read: true },
};
