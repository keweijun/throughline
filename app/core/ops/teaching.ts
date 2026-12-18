// Teaching records (throughline/teaching.py): interactions, the mainline position, pending explanations, and the five
// chat-era side-question operations Codex's skill still promises (deprecated, frozen: sidequestion.open, answer and
// continue, deferred.create, interaction.record). The app's own side questions are branches (core/ops/branches.ts).

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import * as ops from '../course/operations';
import { pyEqual } from '../course/pystr';
import type { Operations } from './registry';

const requireText = ops.requireText;

/** teaching.interaction: a recorded interaction of the given role. */
function interactionOf(r: Records, id: unknown, role: string): Doc {
  const value = typeof id === 'string' ? r.interaction(id) : null;
  if (!value || value.role !== role) throw new OperationError('invalid_interaction', 'Expected a recorded ' + role + ' interaction');
  return value;
}

function activeBranch(r: Records): Doc | null {
  const id = r.setting<string>('teaching/active_branch');
  return id ? r.record<Doc>('sidequestions', id) : null;
}

function clearActive(r: Records): void {
  r.db.run("DELETE FROM course_settings WHERE key = 'teaching/active_branch'");
}

/** teaching.create_deferred: a promised full explanation bound to a later section. */
export function createDeferred(r: Records, plan: ops.Plan, request: Doc): Doc {
  const id = requireText(request, 'id');
  const question = interactionOf(r, requireText(request, 'interaction_id'), 'user');
  const provisional = interactionOf(r, requireText(request, 'provisional_answer_interaction_id'), 'assistant');
  const target = requireText(request, 'target_concept_id');
  ops.validateConcept(plan, target);
  if ((provisional.sequence as number) <= (question.sequence as number)) throw new OperationError('invalid_interaction', 'Provisional answer must follow the question');
  const value: Doc = { id, interaction_id: question.id, target_concept_id: target, provisional_answer_interaction_id: provisional.id };
  const previous = r.all('deferred_explanations').get(id) as Doc | undefined;
  if (previous) {
    if (Object.entries(value).some(([k, v]) => !pyEqual(previous[k], v))) throw new OperationError('id_conflict', id);
    return { deferred_explanation: previous };
  }
  value.status = 'pending';
  r.put('deferred_explanations', id, value);
  return { deferred_explanation: value };
}

/** deferred.resolve: a promised explanation given. */
export function resolveDeferred(r: Records, request: Doc): Doc {
  const item = r.all('deferred_explanations').get(requireText(request, 'id')) as Doc | undefined;
  if (!item) throw new OperationError('unknown_deferred', request.id as string);
  const answer = interactionOf(r, request.answer_interaction_id, 'assistant');
  if ((answer.sequence as number) <= (interactionOf(r, item.provisional_answer_interaction_id, 'assistant').sequence as number))
    throw new OperationError('invalid_interaction', 'Full explanation must follow provisional answer');
  if (item.status === 'resolved' && item.answer_interaction_id !== answer.id) throw new OperationError('id_conflict', item.id as string);
  const updated = { ...item, status: 'resolved', answer_interaction_id: answer.id };
  r.put('deferred_explanations', item.id as string, updated);
  return { deferred_explanation: updated };
}

function openQuestion(r: Records, plan: ops.Plan, request: Doc): Doc {
  const id = requireText(request, 'id');
  const question = interactionOf(r, request.interaction_id, 'user');
  const { category, depth } = request;
  if (!['local', 'prerequisite', 'future', 'repeated', 'extension'].includes(category as string) || !['short', 'long'].includes(depth as string))
    throw new OperationError('invalid_request', 'Provide a supported category and short/long depth');
  const rationale = requireText(request, 'rationale');
  const strategy = requireText(request, 'strategy');
  if (category === 'repeated' && !['new_example', 'concept_bridge', 'alternative_representation'].includes(strategy))
    throw new OperationError('invalid_strategy', 'Repeated confusion requires a new example, concept bridge or alternative representation');
  const deepen = request.explicit_deepen === true;
  const decision: Doc = { interaction_id: question.id, category, depth: deepen ? 'long' : depth, explicit_deepen: deepen, rationale, strategy };
  const target = 'target_concept_id' in request ? request.target_concept_id : null;
  if (category === 'future') ops.validateConcept(plan, target as string);
  decision.target_concept_id = target;
  const previous = r.record<Doc>('sidequestions', id);
  if (previous) {
    if (Object.entries(decision).some(([k, v]) => !pyEqual(previous[k], v))) throw new OperationError('id_conflict', id);
    return { branch: previous };
  }
  if (activeBranch(r)) throw new OperationError('active_branch', 'Resolve or continue the current sidequestion before opening another');
  const position = r.setting('position');
  if (!position) throw new OperationError('missing_mainline', 'Enter a mainline before a sidequestion');
  const value = { id, ...decision, restore_point: position, status: 'open' };
  r.putRecord('sidequestions', id, value);
  r.put('teaching', 'active_branch', id);
  return { branch: value };
}

function getBranch(r: Records, request: Doc): Doc {
  const branch = r.record<Doc>('sidequestions', requireText(request, 'id'));
  if (!branch) throw new OperationError('unknown_branch', request.id as string);
  return branch;
}

function answerQuestion(r: Records, plan: ops.Plan, request: Doc): Doc {
  const branch = getBranch(r, request);
  const answer = interactionOf(r, request.answer_interaction_id, 'assistant');
  if ((answer.sequence as number) <= (interactionOf(r, branch.interaction_id, 'user').sequence as number))
    throw new OperationError('invalid_interaction', 'Answer must follow the question');
  if (branch.answer_interaction_id) {
    if (branch.answer_interaction_id !== answer.id) throw new OperationError('id_conflict', branch.id as string);
    return { branch };
  }
  if (branch.status !== 'open') throw new OperationError('invalid_transition', 'Only an open question can be answered');
  if (branch.category === 'future' && branch.depth === 'short')
    createDeferred(r, plan, { id: branch.id, interaction_id: branch.interaction_id, target_concept_id: branch.target_concept_id, provisional_answer_interaction_id: answer.id });
  branch.answer_interaction_id = answer.id;
  branch.status = branch.depth === 'short' ? 'resumed' : 'waiting';
  r.putRecord('sidequestions', branch.id as string, branch);
  if (branch.status === 'resumed') {
    clearActive(r);
    r.putSetting('position', branch.restore_point);
  }
  return { branch };
}

function continueMainline(r: Records, request: Doc): Doc {
  const branch = getBranch(r, request);
  if (branch.status === 'resumed') return { branch };
  branch.status = 'resumed';
  branch.continued_by_user = true;
  r.putRecord('sidequestions', branch.id as string, branch);
  clearActive(r);
  r.putSetting('position', branch.restore_point);
  return { branch };
}

export const OPERATIONS: Operations = {
  'interaction.record': { run: ({ records, plan }, q) => ({ interaction: ops.recordInteraction(records, plan, q) }) },
  'session.resume': { read: true, run: ({ records, plan }, q) => ops.sessionResume(records, plan, (q.recent_limit as number | undefined) ?? 8) },
  'mainline.enter': { run: ({ records, plan }, q) => ops.mainlineEnter(records, plan, q) },
  'sidequestion.open': { run: ({ records, plan }, q) => openQuestion(records, plan, q) },
  'sidequestion.answer': { run: ({ records, plan }, q) => answerQuestion(records, plan, q) },
  'sidequestion.continue': { run: ({ records }, q) => continueMainline(records, q) },
  'deferred.resolve': { run: ({ records }, q) => resolveDeferred(records, q) },
  'deferred.create': { run: ({ records, plan }, q) => createDeferred(records, plan, q) },
  'deferred.list': { read: true, run: ({ records }) => ({ deferred_explanations: ops.deferredList(records) }) },
  'interaction.read': {
    read: true,
    run: ({ records }, q) => {
      const value = records.interaction(requireText(q, 'id'));
      if (!value) throw new OperationError('invalid_interaction', 'Unknown interaction ID');
      return { interaction: value };
    },
  },
};

