// The mistakes book (throughline/mistakes.py, issue #219): the learner's misses, read from what the course already
// records, never stored. It holds every missed exercise part (a section's exercise, a chapter quiz question or a
// written review answer), every wrong recall answer, and an idea whose check questions were missed more than once, the
// point at which a miss stops being a slip (ADR 0010). An entry the learner later gets right stays, marked with when:
// there is nothing to clear.

import type { Doc } from '../db/record';
import type { Records } from '../course/records';
import { ideaKey } from '../course/memory';
import { get, isDoc, pyStr, truthy } from './python';
import type { OpContext, Operations } from './registry';
import { MISSES } from './review';

const REPEATED_CHECKS = 2; // check misses on one idea before it is a mistake rather than a slip, as for a difficulty

function partText(part: unknown): string {
  if (isDoc(part)) return ['label', 'text'].filter((k) => truthy(get(part, k))).map((k) => pyStr(part[k])).join(' ');
  return pyStr(part);
}

function kindOf(task: Doc): string {
  const origin = get(task, 'origin');
  return origin === 'review' ? 'review' : origin === 'chapter_quiz' ? 'quiz' : 'exercise';
}

function tested(task: Doc): string[] {
  const ids = get(task, 'tests_concept_ids');
  return truthy(ids) ? (ids as string[]) : [task.concept_id as string];
}

function base(task: Doc, conceptIds?: string[] | null): Doc {
  const testedIds = truthy(conceptIds) ? (conceptIds as string[]) : tested(task);
  const out: Doc = {
    kind: kindOf(task),
    concept_id: testedIds[0],
    concept_ids: testedIds,
    task_id: task.id,
    question: task.question,
  };
  if (truthy(get(task, 'chapter_id'))) out.chapter_id = task.chapter_id;
  return out;
}

/** Each assessment with what that answer itself got for each part. An assessment records it (`attempt`); one recorded
 * before that carries each part's latest status forward (`parts`), so a status repeated from the assessment before is
 * not counted again, and one with no parts at all is read from its outcome. */
function attempts(task: Doc): [string[], Doc][] {
  const found: [string[], Doc][] = [];
  let before: string[] | null = null;
  const count = truthy(get(task, 'parts')) ? (task.parts as unknown[]).length : 1;
  for (const entry of ((get(task, 'history', []) as Doc[] | null) ?? [])) {
    if (get(entry, 'action') !== 'assess') continue;
    let statuses: string[];
    if ('attempt' in entry) {
      statuses = [...(entry.attempt as string[])];
    } else if (truthy(get(entry, 'parts'))) {
      const ep = entry.parts as string[];
      statuses = ep.map((s, i) => (before === null || i >= before.length || s !== before[i] ? s : 'not_attempted'));
      before = ep;
    } else if (count === 1) {
      statuses = [get(entry, 'outcome') === 'passed' ? 'correct' : 'not_yet'];
    } else {
      continue;
    }
    found.push([statuses, entry]);
  }
  return found;
}

/** One entry per part missed in an assessment: the answer and feedback of its latest miss, and when a later assessment
 * found that part correct. A part that names the sections it tests is filed under them. */
function missedParts(task: Doc, assessedAt: Map<string, unknown>): Doc[] {
  const found: Doc[] = [];
  const assessments = attempts(task).map(
    ([statuses, h]) => [statuses, h, assessedAt.get(get(h, 'evidence_id') as string) ?? null] as const,
  );
  const width = assessments.reduce((m, [s]) => Math.max(m, s.length), 0);
  const parts = truthy(get(task, 'parts')) ? (task.parts as unknown[]) : [];
  for (let index = 0; index < width; index++) {
    const statuses = assessments.map(([s, h, at]) => [index < s.length ? s[index] : null, h, at] as const);
    const missed: number[] = [];
    statuses.forEach(([status], i) => {
      if ((MISSES as readonly unknown[]).includes(status)) missed.push(i);
    });
    if (!missed.length) continue;
    const last = missed[missed.length - 1];
    const rightHit = statuses.slice(last + 1).find(([status]) => status === 'correct');
    const right = rightHit ? rightHit[2] : null;
    const [, entry, at] = statuses[last];
    const part = index < parts.length ? parts[index] : null;
    const own = isDoc(part) ? (get(part, 'concept_ids') as string[] | undefined) : undefined;
    found.push({
      ...base(task, own),
      id: `part:${task.id}:${index}`,
      ...(parts.length > 1 && index < parts.length ? { part: partText(parts[index]) } : {}),
      answer: get(entry, 'answer', ''),
      feedback: get(entry, 'feedback', ''),
      missed_at: truthy(statuses[missed[0]][2]) ? statuses[missed[0]][2] : at,
      last_missed_at: at,
      right_at: right,
    });
  }
  return found;
}

type IdeaAnswer = {
  time: number;
  correct: boolean;
  where: { kind: 'task'; task: Doc } | { kind: 'check'; lesson: Doc; step: Doc };
};

/** Every answer on an idea, recall or check, as {time, correct, where}: what marks a miss on it as since got right. */
function ideasMap(r: Records, tasks: Doc[]): Map<string, IdeaAnswer[]> {
  const answers = new Map<string, IdeaAnswer[]>();
  const push = (k: string, item: IdeaAnswer) => {
    const list = answers.get(k);
    if (list) list.push(item);
    else answers.set(k, [item]);
  };
  for (const task of tasks) {
    const ans = get(task, 'answer');
    const idea = get(task, 'idea');
    if (truthy(ans) && truthy(idea)) {
      const a = ans as Doc;
      const at = get(a, 'at');
      push(ideaKey(idea as string), {
        time: truthy(at) ? (at as number) : 0,
        correct: Boolean(a.correct),
        where: { kind: 'task', task },
      });
    }
  }
  for (const lesson of r.list<Doc>('lessons')) {
    for (const step of lesson.steps as Doc[]) {
      const check = get(step, 'check');
      const ans = get(step, 'answer');
      if (truthy(check) && truthy(ans)) {
        const c = check as Doc;
        const a = ans as Doc;
        push(ideaKey(c.idea as string), {
          time: a.answered_at as number,
          correct: Boolean(a.correct),
          where: { kind: 'check', lesson, step },
        });
      }
    }
  }
  for (const [k, list] of answers) answers.set(k, [...list].sort((a, b) => a.time - b.time));
  return answers;
}

function rightAfter(answers: IdeaAnswer[], at: number): number | null {
  const hit = answers.find((a) => a.correct && a.time > at);
  return hit ? hit.time : null;
}

/** The mistakes book, open entries first (newest miss first), then those since got right (most recent first). */
function entries({ records: r }: OpContext): Doc {
  const tasks = r.list<Doc>('practice_tasks').filter((t) => !['replaced', 'retired'].includes(get(t, 'status') as string));
  const assessedAt = new Map<string, unknown>(r.list<Doc>('evidence').map((e) => [e.id as string, get(e, 'assessed_at', null)]));
  const ideas = ideasMap(r, tasks);
  const found: Doc[] = [];
  for (const task of tasks) {
    found.push(...missedParts(task, assessedAt));
    const ans = get(task, 'answer') as Doc | undefined;
    if (truthy(ans) && !truthy(ans!.correct)) {
      const options = task.options as Doc[];
      const chosen = ans!.choice === 'unsure' ? null : options[ans!.choice as number];
      const right = options[task.correct as number];
      const rawAt = get(ans!, 'at');
      const at = truthy(rawAt) ? (rawAt as number) : 0;
      const idea = get(task, 'idea', '') as string;
      found.push({
        ...base(task),
        id: `recall:${task.id}`,
        idea,
        chosen: chosen ? chosen.text : null,
        why: (chosen ?? right).explanation,
        correct_answer: right.text,
        missed_at: at,
        last_missed_at: at,
        right_at: rightAfter(ideas.get(ideaKey(idea)) ?? [], at),
      });
    }
  }
  for (const [key, answers] of ideas) {
    const missed = answers.filter((a) => !a.correct && a.where.kind === 'check');
    if (missed.length < REPEATED_CHECKS) continue;
    const lastMissed = missed[missed.length - 1];
    const at = lastMissed.time;
    const { lesson, step } = lastMissed.where as { kind: 'check'; lesson: Doc; step: Doc };
    const check = step.check as Doc;
    const ans = step.answer as Doc;
    const options = check.options as Doc[];
    const chosen = truthy(ans.unsure) ? null : options[ans.choice as number];
    const right = options[check.correct as number];
    found.push({
      id: 'check:' + key,
      kind: 'check',
      concept_id: lesson.concept_id,
      concept_ids: [lesson.concept_id],
      turn_id: step.turn_id,
      idea: check.idea,
      question: check.question,
      chosen: chosen ? chosen.text : null,
      why: (chosen ?? right).explanation,
      correct_answer: right.text,
      missed_at: missed[0].time,
      last_missed_at: at,
      right_at: rightAfter(answers, at),
    });
  }
  const open = found
    .filter((e) => !truthy(e.right_at))
    .sort((a, b) => (truthy(b.last_missed_at) ? (b.last_missed_at as number) : 0) - (truthy(a.last_missed_at) ? (a.last_missed_at as number) : 0));
  const right = found.filter((e) => truthy(e.right_at)).sort((a, b) => (b.right_at as number) - (a.right_at as number));
  return { entries: [...open, ...right] };
}

export const OPERATIONS: Operations = {
  'mistakes.list': { run: entries, read: true },
};
