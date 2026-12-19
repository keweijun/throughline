// In-app side questions (throughline/branches.py): durable side lanes off the teaching mainline. A teacher decision
// never moves the course checkpoint; the learner's choice of a foundation supplement and returning are recorded here.

import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import * as ops from '../course/operations';
import { pyEqual } from '../course/pystr';
import { createDeferred } from './teaching';
import type { Operations } from './registry';

const requireText = ops.requireText;
const IMAGE_NAME = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/;
const MAX_IMAGES = 6;

/** images.validate: the request's attached images, 1 to MAX distinct stored images; none when it has none. */
export function validateImages(folder: string, request: Doc, key = 'images'): string[] {
  if (!(key in request)) return [];
  const images = request[key];
  if (!Array.isArray(images) || images.length < 1 || images.length > MAX_IMAGES || new Set(images).size !== images.length)
    throw new OperationError('invalid_request', `${key} must list 1 to ${MAX_IMAGES} distinct images`);
  for (const name of images) {
    const file = typeof name === 'string' && IMAGE_NAME.test(name) ? join(folder, 'answer_images', name) : null;
    if (!file || !existsSync(file) || !statSync(file).isFile()) throw new OperationError('unknown_image', 'Unknown image');
  }
  return [...(images as string[])];
}

/** migrations.lecture_excerpt: what a side question keeps of the lesson its passage came from. */
export function lectureExcerpt(turn: Doc): Doc {
  const concept = ((((turn.prompt_snapshot as Doc | undefined) ?? {}).context as Doc | undefined) ?? {}).concept as Doc | undefined ?? {};
  return {
    id: turn.id,
    concept_id: turn.concept_id || concept.id || null,
    title: turn.title || concept.title || null,
    status: turn.status ?? null,
    text: turn.final_text || turn.text || '',
    source_refs: turn.source_refs ?? [],
  };
}

/** branches.exercise_excerpt: the exercise or review question a passage came from, with what was written on it. */
export function exerciseExcerpt(task: Doc): Doc {
  const keep = ['id', 'concept_id', 'origin', 'kind', 'tests_concept_ids', 'question', 'parts', 'options', 'correct', 'answer', 'source_refs'];
  const history = ((task.history as Doc[] | undefined) ?? []).map((entry) =>
    Object.fromEntries(['action', 'question', 'answer', 'feedback', 'outcome', 'parts'].filter((k) => k in entry).map((k) => [k, entry[k]])),
  );
  return { ...Object.fromEntries(keep.filter((k) => k in task).map((k) => [k, task[k]])), history };
}

function branchOf(r: Records, id: string): Doc | null {
  return (r.all('web_branches').get(id) as Doc | undefined) ?? null;
}

export function readBranch(r: Records, request: Doc): Doc {
  const branch = branchOf(r, requireText(request, 'id'));
  if (!branch) throw new OperationError('unknown_branch', request.id as string);
  return branch;
}

const sameList = (a: unknown, b: unknown) => pyEqual(a ?? [], b ?? []);

export function begin(r: Records, folder: string, request: Doc): Doc {
  const id = requireText(request, 'id');
  const question = requireText(request, 'question');
  const images = validateImages(folder, request);
  const previous = branchOf(r, id);
  if (previous) {
    if (
      previous.question !== question ||
      previous.selection !== (request.selection ?? '') ||
      (previous.selected_turn_id ?? null) !== (request.selected_turn_id ?? null) ||
      (previous.selected_task_id ?? null) !== (request.selected_task_id ?? null) ||
      !sameList(previous.images, images)
    )
      throw new OperationError('id_conflict', id);
    return { branch: previous };
  }
  const position = r.setting<Doc>('position');
  if (!position) throw new OperationError('missing_mainline', 'Start a lesson before asking a side question');
  const selectedId = (request.selected_turn_id as string | null | undefined) ?? null;
  const selected = selectedId ? r.turnWithSnapshots(selectedId) : null;
  if (selectedId && (!selected || selected.channel !== 'mainline')) throw new OperationError('invalid_selection', 'Selected passage must belong to a lecture');
  // A passage from an exercise, its feedback or a review question brings that question along.
  const taskId = (request.selected_task_id as string | null | undefined) ?? null;
  const task = taskId ? ((r.all('practice_tasks').get(taskId) as Doc | undefined) ?? null) : null;
  if (taskId && !task) throw new OperationError('invalid_selection', 'Selected passage must belong to an exercise');
  // The current lecture is the section's own lesson; a chapter recap anchored there is not the mainline.
  const mains = r.briefTurns().filter((t) => t.channel === 'mainline' && t.concept_id === position.concept_id && !t.chapter_id);
  const currentId = mains.length ? mains[mains.length - 1].id : null;
  if (request.main_turn_id && request.main_turn_id !== currentId) throw new OperationError('stale_mainline', 'Refresh the current lecture before asking');
  const anchor = 'anchor' in request ? request.anchor : {};
  if (typeof anchor !== 'object' || anchor === null || Array.isArray(anchor)) throw new OperationError('invalid_request', 'anchor must be an object');
  const branch: Doc = {
    id,
    question,
    selection: request.selection ?? '',
    anchor,
    restore_point: position,
    main_turn_id: currentId,
    selected_turn_id: selectedId,
    selected_lecture: selected ? lectureExcerpt(selected) : null,
    turn_id: 'branch:' + id,
    status: 'unanswered',
    decision: null,
    choice: null,
    created_at: ops.now(),
    replies: [],
  };
  if (task) Object.assign(branch, { selected_task_id: taskId, selected_exercise: exerciseExcerpt(task) });
  if (images.length) branch.images = images;
  r.put('web_branches', id, branch);
  return { branch };
}

export function decide(r: Records, plan: ops.Plan, request: Doc): Doc {
  const branch = readBranch(r, request);
  if (branch.status !== 'unanswered') return { branch };
  const turn = r.turn(branch.turn_id as string);
  if (!turn || turn.status !== 'completed') throw new OperationError('incomplete_answer', 'Complete reply required');
  let decision = 'decision' in request ? request.decision : {};
  if (typeof decision !== 'object' || decision === null || Array.isArray(decision)) throw new OperationError('invalid_decision', 'Teacher decision must be an object');
  const d = decision as Doc;
  if (
    !['short', 'long'].includes(d.depth as string) ||
    !['local', 'prerequisite', 'future', 'repeated', 'extension'].includes(d.category as string) ||
    typeof d.rationale !== 'string' ||
    !d.rationale.trim() ||
    typeof d.suggest_supplement !== 'boolean'
  )
    throw new OperationError('invalid_decision', 'Teacher decision is incomplete');
  if (d.suggest_supplement && !String(d.supplement_goal ?? '').trim()) throw new OperationError('invalid_decision', 'Supplement goal required');
  if (d.category === 'future' && d.depth === 'short') {
    try {
      createDeferred(r, plan, {
        id: 'web:' + branch.id,
        interaction_id: 'stream-user:' + branch.turn_id,
        provisional_answer_interaction_id: 'stream:' + branch.turn_id,
        target_concept_id: d.target_concept_id,
      });
    } catch (error) {
      // An unknown target section loses only the schedule, never the answer's route note.
      if (!(error instanceof OperationError) || !['invalid_request', 'unknown_concept'].includes(error.code)) throw error;
      decision = { ...d, target_concept_id: null };
    }
  }
  const updated = { ...branch, decision, status: d.suggest_supplement ? 'suggested' : 'answered' };
  r.put('web_branches', branch.id as string, updated);
  return { branch: updated };
}

export function choose(r: Records, request: Doc): Doc {
  const branch = readBranch(r, request);
  if (branch.from_sender) throw new OperationError('read_only', "A question that came with a shared course is the sender's");
  const choice = request.choice;
  if (choice !== 'accept' && choice !== 'decline') throw new OperationError('invalid_choice', 'accept or decline required');
  if (branch.choice) {
    if (branch.choice !== choice) throw new OperationError('invalid_transition', 'Suggestion already decided');
    return { branch };
  }
  if (branch.status !== 'suggested') throw new OperationError('invalid_transition', 'No supplement suggestion');
  if (choice === 'accept') {
    if (!pyEqual(r.setting('position'), branch.restore_point)) throw new OperationError('stale_branch', 'Mainline changed; ask again in current context');
    const main = branch.main_turn_id ? r.turn(branch.main_turn_id as string) : null;
    if (main && main.status === 'running') throw new OperationError('main_running', 'Pause mainline before accepting');
    branch.supplement_turn_id = 'supplement:' + branch.id;
  }
  Object.assign(branch, { choice, status: choice === 'accept' ? 'supplement' : 'answered' });
  r.put('web_branches', branch.id as string, branch);
  return { branch };
}

export function returnMainline(r: Records, request: Doc): Doc {
  const branch = readBranch(r, request);
  // Never restore an old position over newer navigation. Returning controls reading, not progress.
  branch.returned = true;
  r.put('web_branches', branch.id as string, branch);
  return { branch, position: r.setting('position') };
}

export function listing(r: Records): Doc {
  const branches = r.list<Doc>('web_branches');
  for (const branch of branches) if (!('created_at' in branch)) branch.created_at = (r.turn(branch.turn_id as string) ?? {}).started_at ?? 0;
  return {
    branches: branches.sort((a, b) => (a.created_at as number) - (b.created_at as number) || ((a.id as string) < (b.id as string) ? -1 : (a.id as string) > (b.id as string) ? 1 : 0)),
  };
}

export function reply(r: Records, folder: string, request: Doc): Doc {
  const branch = readBranch(r, request);
  if (branch.from_sender) throw new OperationError('read_only', "A question that came with a shared course is the sender's; ask your own instead");
  const id = requireText(request, 'reply_id');
  const question = requireText(request, 'question');
  const selection = 'selection' in request ? request.selection : '';
  if (typeof selection !== 'string') throw new OperationError('invalid_request', 'selection must be text');
  const images = validateImages(folder, request);
  if (!('replies' in branch)) branch.replies = [];
  const replies = branch.replies as Doc[];
  const previous = replies.find((x) => x.id === id);
  if (previous) {
    if (previous.question !== question || previous.selection !== selection || !sameList(previous.images, images)) throw new OperationError('id_conflict', id);
    return { branch, reply: previous };
  }
  for (const turnId of [branch.turn_id, branch.supplement_turn_id, ...replies.map((x) => x.turn_id)]) {
    if (!turnId) continue;
    const turn = r.turn(turnId as string);
    if (!turn || turn.status !== 'completed') throw new OperationError('incomplete_answer', 'Finish or regenerate the earlier reply before following up');
  }
  const item: Doc = { id, question, selection, turn_id: 'reply:' + branch.id + ':' + id, created_at: ops.now() };
  if (images.length) item.images = images;
  replies.push(item);
  r.put('web_branches', branch.id as string, branch);
  return { branch, reply: item };
}

export const OPERATIONS: Operations = {
  'branch.begin': { run: ({ records, folder }, q) => begin(records, folder, q) },
  'branch.read': { read: true, run: ({ records }, q) => ({ branch: readBranch(records, q) }) },
  'branch.decide': { run: ({ records, plan }, q) => decide(records, plan, q) },
  'branch.choose': { run: ({ records }, q) => choose(records, q) },
  'branch.return': { run: ({ records }, q) => returnMainline(records, q) },
  'branch.list': { read: true, run: ({ records }) => listing(records) },
  'branch.reply': { run: ({ records, folder }, q) => reply(records, folder, q) },
};
