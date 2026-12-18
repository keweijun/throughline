// Drill sessions (throughline/drills.py, ADR 0025): review with a fast teacher over the Review place's scope. A
// session is a conversation, kept and reopened at will, never finished or due: each teacher turn may add questions,
// which are review questions (origin review) answered and assessed as before, so their misses reach the mistakes book
// and their passes are evidence. A chapter's drill and a warm-up before a section are sessions with a fixed scope.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import type { Plan } from '../course/operations';
import { pyLen, pyStrip } from '../course/pystr';
import { recordResult } from './handoffs';
import { FormatError, reviewQuestions } from './practice';
import { get, isDoc, now, requireText, truthy } from './python';
import type { OpContext, Operations } from './registry';
import { scopeBasis, scopeSections, warmUps } from './review';

const SESSIONS = 'drill_sessions';
const KINDS = ['drill', 'chapter', 'warm_up'] as const;
// Ways the fast teacher runs (issue #229); each is a guide in its prompt (prompts.DRILL_WAYS), not a page of its own.
// Review offers the walkthrough and plain questions (ADR 0030); the other three stay for sessions begun with them.
const WAYS = ['questions', 'walkthrough', 'explain', 'oral', 'confusable'] as const;
const MAX_MESSAGE = 4000;
const MAX_LABEL = 120;
const MAX_TITLE = 200;
const MAX_NOTE = 1000;
const MAX_WRITTEN = 30; // a mock exam's sanity cap; Codex decides the paper's length

// ---- drill operations -----------------------------------------------------------------------------------------------

function parseScope(value: unknown): Doc {
  if (value === null || value === undefined) return {};
  if (
    !isDoc(value) ||
    Object.keys(value).some((k) => k !== 'chapter_ids' && k !== 'concept_ids') ||
    !['chapter_ids', 'concept_ids'].every((k) => {
      const list = get(value, k, []);
      return Array.isArray(list) && list.every((i) => typeof i === 'string');
    })
  ) {
    throw new OperationError('invalid_request', 'scope lists chapter_ids and concept_ids');
  }
  const out: Doc = {};
  for (const k of ['chapter_ids', 'concept_ids']) {
    if (truthy(get(value, k))) out[k] = [...new Set(value[k] as string[])];
  }
  return out;
}

/** The studied sections a session covers, in route order (as a review set's, ADR 0014). */
export function sections(r: Records, plan: Plan, value: Doc): string[] {
  return scopeSections(r, plan, value);
}

/** A new session over a scope: everything studied, chosen chapters or sections, one chapter (`chapter`) or the
 * studied prerequisites of a section about to be learned (`warm_up`). A scope with nothing studied is refused. */
function create({ records: r, plan }: OpContext, request: Doc): Doc {
  const identifier = requireText(request, 'id');
  const previous = r.all(SESSIONS).get(identifier) as Doc | undefined;
  if (previous) return { session: previous, sections: sections(r, plan, previous) };
  const kind = get(request, 'kind', 'drill');
  if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind))
    throw new OperationError('invalid_request', 'kind must be drill, chapter or warm_up');
  const value: Doc = { id: identifier, kind, created_at: now(), turn_ids: [] };
  const rawWay = get(request, 'way');
  const way = truthy(rawWay) ? rawWay : 'questions';
  if (typeof way !== 'string' || !(WAYS as readonly string[]).includes(way))
    throw new OperationError('invalid_request', 'way is one of ' + WAYS.join(', '));
  if (way !== 'questions') value.way = way;
  if (kind === 'chapter') {
    const chapter = requireText(request, 'chapter_id');
    if (!plan.chapters.some((c) => c.id === chapter)) throw new OperationError('unknown_chapter', chapter);
    value.chapter_id = chapter;
    value.scope = { chapter_ids: [chapter] };
  } else if (kind === 'warm_up') {
    value.concept_id = requireText(request, 'concept_id');
    // The prerequisites the warm-up was offered for, not practised for a while; the others need no warming up.
    const offered = (warmUps(r, plan, {}).warm_ups as Doc)[value.concept_id as string];
    if (truthy(offered)) value.prerequisite_ids = offered;
  } else {
    const scope = parseScope(get(request, 'scope'));
    if (truthy(scope)) value.scope = scope;
  }
  const covered = sections(r, plan, value);
  if (!covered.length) throw new OperationError('nothing_to_review', 'Nothing studied matches this review yet');
  return { session: r.put(SESSIONS, identifier, value), sections: covered };
}

function readSession(r: Records, identifier: string): Doc {
  const value = r.all(SESSIONS).get(identifier) as Doc | undefined;
  if (value === undefined) throw new OperationError('unknown_session', identifier);
  return value;
}

/** Record a teacher turn of the session, in order, with the learner's message that asked for it, if any. */
function addTurn({ records: r }: OpContext, request: Doc): Doc {
  const value = readSession(r, requireText(request, 'id'));
  const turnId = requireText(request, 'turn_id');
  const rawMessage = get(request, 'message');
  const message = truthy(rawMessage) ? rawMessage : '';
  if (typeof message !== 'string' || pyLen(message) > MAX_MESSAGE)
    throw new OperationError('invalid_request', `A message has at most ${MAX_MESSAGE} characters`);
  const turnIds = value.turn_ids as string[];
  if (!turnIds.includes(turnId)) {
    turnIds.push(turnId);
    const trimmed = pyStrip(message);
    if (trimmed) {
      if (!('messages' in value)) value.messages = {};
      (value.messages as Doc)[turnId] = trimmed;
    }
    value.updated_at = now();
    r.put(SESSIONS, value.id as string, value);
  }
  return { session: value };
}

/** The questions a turn wrote, validated as review questions over the session's sections: an invalid recall question
 * is dropped, any other invalid question refuses them all (`invalid_review_question`). */
function addQuestions({ records: r, plan }: OpContext, request: Doc): Doc {
  const value = readSession(r, requireText(request, 'id'));
  const turnId = requireText(request, 'turn_id');
  if (!(value.turn_ids as string[]).includes(turnId)) throw new OperationError('invalid_request', 'The turn is not part of this session');
  const existing = r.list<Doc>('practice_tasks').filter((t) => get(t, 'drill_turn_id') === turnId);
  if (existing.length) return { task_ids: existing.map((t) => t.id) };
  let questions: Doc[];
  try {
    questions = reviewQuestions(r, plan, { id: turnId }, { questions: get(request, 'questions') }, { allowed: sections(r, plan, value) });
  } catch (exc) {
    if (exc instanceof FormatError) throw new OperationError('invalid_review_question', exc.message);
    throw exc;
  }
  const ids: string[] = [];
  for (let index = 0; index < questions.length; index++) {
    const question = questions[index];
    const identifier = `${turnId}:${index}`;
    r.put('practice_tasks', identifier, {
      id: identifier,
      concept_id: (question.tests_concept_ids as string[])[0],
      origin: 'review',
      session_id: value.id,
      drill_turn_id: turnId,
      status: 'pending',
      history: [],
      source_refs: [],
      created_at: now(),
      ...question,
    });
    ids.push(identifier);
  }
  return { task_ids: ids };
}

/** What a turn offers to hand to Studio (ADR 0025): `request`, the message Studio is sent, and `label`, what Studio will
 * do, in a few words. One offer per turn; a turn's offer is kept as it was first written. */
function offer({ records: r }: OpContext, request: Doc): Doc {
  const value = readSession(r, requireText(request, 'id'));
  const turnId = requireText(request, 'turn_id');
  if (!(value.turn_ids as string[]).includes(turnId)) throw new OperationError('invalid_request', 'The turn is not part of this session');
  if (!('handoffs' in value)) value.handoffs = {};
  const offers = value.handoffs as Doc;
  if (!(turnId in offers)) {
    const label = get(request, 'label');
    const text = get(request, 'request');
    if (typeof label !== 'string' || !pyStrip(label) || pyLen(pyStrip(label)) > MAX_LABEL)
      throw new OperationError('invalid_request', `label is text of at most ${MAX_LABEL} characters`);
    if (typeof text !== 'string' || !pyStrip(text) || pyLen(pyStrip(text)) > MAX_MESSAGE)
      throw new OperationError('invalid_request', `request is text of at most ${MAX_MESSAGE} characters`);
    offers[turnId] = { label: pyStrip(label), request: pyStrip(text) };
    r.put(SESSIONS, value.id as string, value);
  }
  return { handoff: offers[turnId] };
}

/** A session Codex writes in Studio (issue #229): a mock exam from past papers, a problem set to answer from memory,
 * "drill me on this file". Its questions are review questions under the same rules as a drill's, over the sections it
 * covers (`scope`, else everything studied), with optional `marks`; `exam` shows it as a paper. The learner answers
 * them in Review, where the fast teacher can carry the session on. `handoff_id` links it to the hand-off that asked. */
function write({ records: r, plan }: OpContext, request: Doc): Doc {
  const identifier = requireText(request, 'id');
  const previous = r.all(SESSIONS).get(identifier) as Doc | undefined;
  if (previous) {
    return {
      session: previous,
      task_ids: r
        .list<Doc>('practice_tasks')
        .filter((t) => get(t, 'session_id') === identifier)
        .map((t) => t.id),
    };
  }
  const title = get(request, 'title');
  if (typeof title !== 'string' || !pyStrip(title) || pyLen(pyStrip(title)) > MAX_TITLE)
    throw new OperationError('invalid_request', `title is text of at most ${MAX_TITLE} characters`);
  const note = get(request, 'note');
  if (note !== null && note !== undefined && (typeof note !== 'string' || pyLen(note) > MAX_NOTE))
    throw new OperationError('invalid_request', `note is text of at most ${MAX_NOTE} characters`);
  const exam = get(request, 'exam', false);
  if (typeof exam !== 'boolean') throw new OperationError('invalid_request', 'exam is true or false');
  const value: Doc = {
    id: identifier,
    kind: 'drill',
    origin: 'studio',
    title: pyStrip(title),
    created_at: now(),
    turn_ids: [],
    ...(exam ? { exam: true } : {}),
    ...(typeof note === 'string' && pyStrip(note) ? { note: pyStrip(note) } : {}),
  };
  const scope = parseScope(get(request, 'scope'));
  if (truthy(scope)) value.scope = scope;
  const covered = sections(r, plan, value);
  if (!covered.length) throw new OperationError('nothing_to_review', 'Nothing studied matches this session yet');
  const written = identifier + ':written';
  let questions: Doc[];
  try {
    questions = reviewQuestions(
      r,
      plan,
      { id: written },
      { questions: get(request, 'questions') },
      { strict: true, allowed: covered, cap: MAX_WRITTEN },
    );
  } catch (exc) {
    if (exc instanceof FormatError) throw new OperationError('invalid_review_question', exc.message);
    throw exc;
  }
  r.put(SESSIONS, identifier, value);
  const ids: string[] = [];
  for (let index = 0; index < questions.length; index++) {
    const question = questions[index];
    const taskId = `${written}:${String(index).padStart(2, '0')}`;
    r.put('practice_tasks', taskId, {
      id: taskId,
      concept_id: (question.tests_concept_ids as string[])[0],
      origin: 'review',
      session_id: identifier,
      drill_turn_id: written,
      status: 'pending',
      history: [],
      source_refs: [],
      created_at: now(),
      ...question,
    });
    ids.push(taskId);
  }
  recordResult(r, get(request, 'handoff_id'), { kind: 'session', id: identifier, title: value.title });
  return { session: value, task_ids: ids };
}

/** Every session, newest first, with its turns and questions in order and the sections it covers. */
function listing({ records: r, plan }: OpContext): Doc {
  const tasks = new Map<string, Doc[]>();
  for (const task of r.list<Doc>('practice_tasks')) {
    const sid = get(task, 'session_id');
    if (truthy(sid)) {
      const list = tasks.get(sid as string);
      if (list) list.push(task);
      else tasks.set(sid as string, [task]);
    }
  }
  const known = scopeBasis(r, plan);
  const sessions = r
    .list<Doc>(SESSIONS)
    .sort((a, b) => (get(b, 'updated_at', b.created_at) as number) - (get(a, 'updated_at', a.created_at) as number));
  const found: Doc[] = [];
  for (const value of sessions) {
    // What Codex wrote comes first, then each teacher turn's questions in turn order.
    const turnIds = value.turn_ids as string[];
    const mine = [...(tasks.get(value.id as string) ?? [])].sort((a, b) => {
      const ia = turnIds.indexOf(a.drill_turn_id as string);
      const ib = turnIds.indexOf(b.drill_turn_id as string);
      if (ia !== ib) return ia - ib;
      return (a.id as string) < (b.id as string) ? -1 : (a.id as string) > (b.id as string) ? 1 : 0;
    });
    found.push({
      ...value,
      sections: scopeSections(r, plan, value, known),
      task_ids: mine.map((t) => t.id),
    });
  }
  return { sessions: found };
}

export const OPERATIONS: Operations = {
  'drill.create': { run: create },
  'drill.add_turn': { run: addTurn },
  'drill.questions': { run: addQuestions },
  'drill.offer': { run: offer },
  'drill.write': { run: write },
  'drill.list': { run: listing, read: true },
};
