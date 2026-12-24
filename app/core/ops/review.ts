// Review on request (throughline/review.py, ADR 0014): review sets, the review context the teacher chooses questions
// from, recall answers and warm-ups. Nothing is scheduled: how long ago each studied section was practised is context,
// computed when read.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import { recordInteraction, UNSURE, type Plan } from '../course/operations';
import { pyLen, pyStrip } from '../course/pystr';
import { get, isDoc, now, requireText, truthy } from './python';
import type { OpContext, Operations } from './registry';

export const DAY = 86400;
export const KINDS = ['for_me', 'request', 'warm_up', 'chapter_quiz'] as const;
export const MAX_QUESTIONS = 8; // a sanity cap on one set; the teacher decides how many it needs
export const MAX_REQUEST = 1000;
export const MAX_NOTE = 600;
export const WARM_UP_AFTER = 7 * DAY; // a prerequisite practised longer ago than this is offered as a warm-up
export const MISSES = ['partly_correct', 'not_yet'] as const;
export const RECENT_MISSES = 3;
export const EARLIER_QUESTIONS = 20;

export type ScopeBasis = [string[], Map<string, Doc>, Map<string, string[]>];

/** Sections with a completed lesson of their own (a chapter recap is not one) or any learning evidence, such as
 * sections taught in Codex chat before the app. */
export function studiedSections(r: Records): Set<string> {
  const studied = new Set<string>();
  for (const t of r.briefTurns()) {
    if (t.channel === 'mainline' && t.status === 'completed' && !truthy(t.chapter_id)) studied.add(t.concept_id);
  }
  for (const e of r.list<Doc>('evidence')) studied.add(e.concept_id as string);
  return studied;
}

/** Studied sections still on the route, in route order: what a review may test. Sections skipped before the learner
 * could go back to any section were recorded as deferrals (`chapter-skip:`, `route-skip:`); they are history now and
 * no longer leave a studied section out (ADR 0006). */
export function reviewable(r: Records, plan: Plan): string[] {
  const studied = studiedSections(r);
  return plan.route.filter((cid) => studied.has(cid));
}

function tested(task: Doc): string[] {
  const ids = get(task, 'tests_concept_ids');
  return truthy(ids) ? (ids as string[]) : [task.concept_id as string];
}

function assessments(task: Doc): Doc[] {
  const history = get(task, 'history', []) as Doc[] | null;
  return (history ?? []).filter((h) => get(h, 'action') === 'assess');
}

/** A review question is answered once its recall choice is made or its written answer has been assessed. */
export function answered(task: Doc): boolean {
  return truthy(get(task, 'answer')) || assessments(task).length > 0;
}

/** How a review or quiz question went: right, missed, partly (some parts still open) or unanswered. */
export function outcome(task: Doc): 'right' | 'missed' | 'partly' | 'unanswered' {
  const ans = get(task, 'answer');
  if (truthy(ans)) return truthy((ans as Doc).correct) ? 'right' : 'missed';
  const list = assessments(task);
  const last = list.length ? list[list.length - 1] : null;
  if (!last) return 'unanswered';
  if (get(last, 'outcome') === 'passed') return 'right';
  const parts = truthy(get(last, 'parts')) ? (last.parts as unknown[]) : ['not_yet'];
  return parts.some((p) => (MISSES as readonly unknown[]).includes(p)) ? 'missed' : 'partly';
}

/** The sections a missed or partly answered question counts against (ADR 0014): those of its parts not yet right,
 * when its parts name their sections, else every section it tests. A part that names none stands for them all. */
export function missedSections(task: Doc): string[] {
  const out = outcome(task);
  if (out !== 'missed' && out !== 'partly') return [];
  const testedIds = tested(task);
  const parts = truthy(get(task, 'parts')) ? (task.parts as unknown[]) : [];
  const list = assessments(task);
  const last = list.length ? list[list.length - 1] : null;
  const statuses = last && truthy(get(last, 'parts')) ? (last.parts as unknown[]) : [];
  if (truthy(get(task, 'answer')) || statuses.length !== parts.length || !parts.some((p) => isDoc(p) && truthy(get(p, 'concept_ids')))) {
    return testedIds;
  }
  const behind = new Set<string>();
  for (let i = 0; i < parts.length; i++) {
    if (statuses[i] !== 'correct') {
      const part = parts[i];
      const partIds = isDoc(part) && truthy(get(part, 'concept_ids')) ? (part.concept_ids as string[]) : testedIds;
      for (const cid of partIds) behind.add(cid);
    }
  }
  const filtered = testedIds.filter((cid) => behind.has(cid));
  return filtered.length ? filtered : testedIds;
}

/** When each section was last practised: its latest lesson, assessment or review answer. */
export function lastPractised(r: Records): Map<string, number> {
  const times = new Map<string, number>();
  const seen = (cid: string, at: unknown) => {
    if (truthy(at) && (at as number) > (times.get(cid) ?? 0)) times.set(cid, at as number);
  };
  for (const turn of r.briefTurns()) {
    if (turn.channel === 'mainline' && turn.status === 'completed' && !truthy(turn.chapter_id)) seen(turn.concept_id, turn.started_at);
  }
  const assessed = new Map<string, unknown>();
  for (const item of r.list<Doc>('evidence')) {
    if ('assessment_id' in item) {
      seen(item.concept_id as string, get(item, 'assessed_at'));
      assessed.set(item.id as string, get(item, 'assessed_at'));
    }
  }
  // An answer's evidence is for the first section it tests, but the answer practised every section it tests.
  for (const task of r.list<Doc>('practice_tasks')) {
    const ans = get(task, 'answer');
    const answeredAt = truthy(ans) ? [get(ans as Doc, 'at')] : assessments(task).map((h) => assessed.get(get(h, 'evidence_id') as string));
    for (const cid of tested(task)) {
      for (const at of answeredAt) seen(cid, at);
    }
  }
  return times;
}

/** What scopeSections works from: the reviewable sections, the sections by id and each chapter's sections. */
export function scopeBasis(r: Records, plan: Plan): ScopeBasis {
  return [
    reviewable(r, plan),
    new Map(plan.concepts.map((c) => [c.id as string, c])),
    new Map(plan.chapters.map((c) => [c.id as string, c.concept_ids as string[]])),
  ];
}

/** The sections a set may test: reviewable ones, narrowed by its scope or, for a warm-up, to the section's prerequisites.
 * `known` is what scopeBasis returned, for working out many scopes at once. */
export function scopeSections(r: Records, plan: Plan, value: Doc, known?: ScopeBasis): string[] {
  const [allowed, concepts, chapters] = known ?? scopeBasis(r, plan);
  if (get(value, 'kind') === 'warm_up') {
    const concept = concepts.get(get(value, 'concept_id') as string);
    // A drill's warm-up keeps the stale prerequisites it was offered for; a set's covered them all.
    const wantedList = 'prerequisite_ids' in value ? (value.prerequisite_ids as string[]) : concept ? ((get(concept, 'prerequisites', []) as string[]) ?? []) : [];
    const wanted = new Set(wantedList);
    return allowed.filter((c) => wanted.has(c));
  }
  const rawScope = get(value, 'scope');
  const scope = truthy(rawScope) ? (rawScope as Doc) : {};
  if (!truthy(scope)) return allowed;
  const wanted = new Set<string>(get(scope, 'concept_ids', []) as string[]);
  for (const ch of get(scope, 'chapter_ids', []) as string[]) {
    for (const cid of chapters.get(ch) ?? []) wanted.add(cid);
  }
  return allowed.filter((c) => wanted.has(c));
}

/** The review context (ADR 0014): what the teacher chooses questions from, for the sections in a set's scope. */
function context({ records: r, plan }: OpContext, request: Doc): Doc {
  const nowVal = Object.hasOwn(request, 'now') ? (request.now as number) : now();
  let sections = get(request, 'sections') as string[] | null | undefined;
  if (truthy(get(request, 'set_id'))) {
    const setDoc = (r.all('review_sets').get(request.set_id as string) as Doc | undefined) ?? {};
    sections = scopeSections(r, plan, setDoc);
  }
  if (sections === null || sections === undefined) sections = reviewable(r, plan);
  const concepts = new Map(plan.concepts.map((c) => [c.id as string, c]));
  const practised = lastPractised(r);
  const tasks = r
    .list<Doc>('practice_tasks')
    .sort((a, b) => ((get(a, 'created_at', 0) as number) ?? 0) - ((get(b, 'created_at', 0) as number) ?? 0));
  const lessons = new Map<string, Doc>();
  for (const lesson of r.list<Doc>('lessons').sort((a, b) => ((get(a, 'created_at', 0) as number) ?? 0) - ((get(b, 'created_at', 0) as number) ?? 0))) {
    // A lesson none of whose steps was shown yet is not one the learner took.
    if ((lesson.steps as Doc[]).some((s) => truthy(get(s, 'turn_id')))) lessons.set(lesson.concept_id as string, lesson);
  }
  const result: Doc[] = [];
  for (const cid of sections) {
    const concept = concepts.get(cid) ?? {};
    const mine = tasks.filter((t) => tested(t).includes(cid) && !['replaced', 'retired'].includes(get(t, 'status') as string));
    const misses = mine
      .filter((t) => missedSections(t).includes(cid))
      .map((t) => t.question)
      .slice(-RECENT_MISSES);
    const entry: Doc = {
      id: cid,
      title: get(concept, 'title', cid),
    };
    for (const k of ['core_question', 'objective']) {
      if (truthy(get(concept, k))) entry[k] = concept[k];
    }
    entry.days_since_practised = practised.has(cid) ? Math.floor((nowVal - practised.get(cid)!) / DAY) || 0 : null;
    entry.recent_misses = misses;
    entry.set_aside = mine.filter((t) => get(t, 'status') === 'deferred').map((t) => t.question);
    const lesson = lessons.get(cid);
    if (lesson) entry.lesson_steps = (lesson.steps as Doc[]).map((s) => s.title);
    result.push(entry);
  }
  const earlier = tasks
    .filter((t) => ['review', 'chapter_quiz'].includes(get(t, 'origin') as string))
    .map((t) => ({ question: t.question, sections: tested(t), outcome: outcome(t) }))
    .slice(-EARLIER_QUESTIONS);
  return { sections: result, earlier };
}

function optionalText(value: unknown, limit: number, name: string): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || pyLen(value) > limit) throw new OperationError('invalid_request', `${name} must be text of at most ${limit} characters`);
  return pyStrip(value) || null;
}

/** A review set asked for now (ADR 0014). Its questions are written by a practice job with purpose review. */
function create({ records: r, plan }: OpContext, request: Doc): Doc {
  const identifier = requireText(request, 'id');
  const previous = r.all('review_sets').get(identifier) as Doc | undefined;
  if (previous) return { set: previous, sections: scopeSections(r, plan, previous) };
  const kind = get(request, 'kind');
  if (typeof kind !== 'string' || !(KINDS as readonly string[]).includes(kind) || kind === 'chapter_quiz')
    throw new OperationError('invalid_request', 'kind must be for_me, request or warm_up');
  const value: Doc = { id: identifier, kind, created_at: now() };
  const text = optionalText(get(request, 'request'), MAX_REQUEST, 'request');
  if (kind === 'request' && !text && !truthy(get(request, 'scope'))) throw new OperationError('empty_request', 'Say what to review or choose chapters');
  if (text) value.request = text;
  const scope = get(request, 'scope');
  if (truthy(scope)) {
    if (
      !isDoc(scope) ||
      Object.keys(scope).some((k) => k !== 'chapter_ids' && k !== 'concept_ids') ||
      !['chapter_ids', 'concept_ids'].every((k) => {
        const list = get(scope, k, []);
        return Array.isArray(list) && list.every((i) => typeof i === 'string');
      })
    ) {
      throw new OperationError('invalid_request', 'scope lists chapter_ids and concept_ids');
    }
    const cleaned: Doc = {};
    for (const k of ['chapter_ids', 'concept_ids']) {
      if (truthy(get(scope, k))) cleaned[k] = [...new Set(scope[k] as string[])];
    }
    value.scope = cleaned;
  }
  if (kind === 'warm_up') value.concept_id = requireText(request, 'concept_id');
  if (truthy(get(request, 'prepared'))) value.prepared = true;
  const sections = scopeSections(r, plan, value);
  if (!sections.length) throw new OperationError('nothing_to_review', 'Nothing studied matches this review yet');
  return { set: r.put('review_sets', identifier, value), sections };
}

/** A chapter quiz is a review set scoped to its chapter (ADR 0014); its id is the quiz's. */
export function chapterQuizSet(r: Records, quizId: string, chapterId: string, createdAt?: number): Doc {
  const existing = r.all('review_sets').get(quizId) as Doc | undefined;
  if (existing) return existing;
  return r.put('review_sets', quizId, {
    id: quizId,
    kind: 'chapter_quiz',
    chapter_id: chapterId,
    scope: { chapter_ids: [chapterId] },
    created_at: createdAt || now(),
  });
}

/** Review for me uses the prepared set: it becomes an ordinary set, dated now. */
function takePrepared({ records: r }: OpContext, request: Doc): Doc {
  const value = r.all('review_sets').get(requireText(request, 'id')) as Doc | undefined;
  if (!value || !truthy(get(value, 'prepared'))) throw new OperationError('unknown_review_set', 'No prepared review set');
  delete value.prepared;
  value.created_at = now();
  return { set: r.put('review_sets', value.id as string, value) };
}

/** Every set with its questions' outcomes, newest first; a prepared set stays hidden until asked for. */
function sets({ records: r }: OpContext): Doc {
  const tasks = r.list<Doc>('practice_tasks').filter((t) => truthy(get(t, 'set_id')));
  const reviewSets = r
    .list<Doc>('review_sets')
    .sort((a, b) => ((get(b, 'created_at', 0) as number) ?? 0) - ((get(a, 'created_at', 0) as number) ?? 0));
  const listed: Doc[] = [];
  for (const value of reviewSets) {
    const mine = tasks.filter((t) => t.set_id === value.id);
    const outcomes = mine.map(outcome);
    const taskIds = [...mine]
      .sort((a, b) => ((a.id as string) < (b.id as string) ? -1 : (a.id as string) > (b.id as string) ? 1 : 0))
      .map((t) => t.id);
    listed.push({
      ...value,
      task_ids: taskIds,
      answered: outcomes.filter((o) => o !== 'unanswered').length,
      right: outcomes.filter((o) => o === 'right').length,
      open: mine.length > 0 && !truthy(get(value, 'closed_at')) && outcomes.includes('unanswered'),
    });
  }
  return { sets: listed };
}

function close({ records: r }: OpContext, request: Doc): Doc {
  const value = r.all('review_sets').get(requireText(request, 'id')) as Doc | undefined;
  if (!value) throw new OperationError('unknown_review_set', 'Unknown review set');
  if (!truthy(get(value, 'closed_at'))) {
    value.closed_at = now();
    r.put('review_sets', value.id as string, value);
  }
  return { set: value };
}

/** A recall question's choice (ADR 0014): feedback comes from the explanations it was written with. It is recorded
 * once, as an interaction, and is never learning evidence. */
function answer({ records: r, plan }: OpContext, request: Doc): Doc {
  const task = r.all('practice_tasks').get(requireText(request, 'task_id')) as Doc | undefined;
  if (!task || get(task, 'kind') !== 'recall') throw new OperationError('unknown_exercise', 'Only a recall question is answered by choosing');
  if (truthy(get(task, 'answer'))) return { task };
  const choice = get(request, 'choice');
  const options = task.options as Doc[];
  if (choice !== UNSURE && (typeof choice !== 'number' || !Number.isInteger(choice) || choice < 0 || choice >= options.length))
    throw new OperationError('invalid_request', 'choice is an option index or unsure');
  const iid = 'review-answer:' + (task.id as string);
  const text = typeof choice === 'number' ? (options[choice].text as string) : "I'm not sure";
  recordInteraction(r, plan, { id: iid, role: 'user', kind: 'review_answer', concept_id: task.concept_id, text });
  task.answer = { choice, correct: choice === task.correct, interaction_id: iid, at: now() };
  task.status = 'attempted';
  return { task: r.put('practice_tasks', task.id as string, task) };
}

/** Sections whose lesson has not started and that build on a studied prerequisite not practised for a while, with
 * those prerequisites; offered once each (ADR 0014). `sections` are those a review may test, in route order, and
 * `reviewable` counts them. */
export function warmUps(r: Records, plan: Plan, request: Doc): Doc {
  const nowVal = Object.hasOwn(request, 'now') ? (request.now as number) : now();
  const ordered = reviewable(r, plan);
  const allowed = new Set(ordered);
  const practised = lastPractised(r);
  const started = new Set(
    r
      .briefTurns()
      .filter((t) => t.channel === 'mainline' && !truthy(t.chapter_id))
      .map((t) => t.concept_id),
  );
  const done = new Set<string>([
    ...r.list<Doc>('review_warm_ups').map((w) => w.concept_id as string),
    ...r
      .list<Doc>('review_sets')
      .filter((s) => get(s, 'kind') === 'warm_up')
      .map((s) => s.concept_id as string),
    ...r
      .list<Doc>('drill_sessions')
      .filter((s) => get(s, 'kind') === 'warm_up')
      .map((s) => s.concept_id as string),
  ]);
  const routeSet = new Set(plan.route);
  const offers: Doc = {};
  for (const concept of plan.concepts) {
    const cid = concept.id as string;
    if (started.has(cid) || done.has(cid) || !routeSet.has(cid)) continue;
    const stale = ((get(concept, 'prerequisites', []) as string[]) ?? []).filter(
      (p) => allowed.has(p) && nowVal - (practised.get(p) ?? 0) >= WARM_UP_AFTER,
    );
    if (stale.length) offers[cid] = stale;
  }
  return { warm_ups: offers, reviewable: ordered.length, sections: ordered };
}

function dismissWarmUp({ records: r }: OpContext, request: Doc): Doc {
  const cid = requireText(request, 'concept_id');
  r.put('review_warm_ups', cid, { concept_id: cid, dismissed_at: now() });
  return { dismissed: cid };
}

export const OPERATIONS: Operations = {
  'review.context': { run: context, read: true },
  'review.create': { run: create },
  'review.take_prepared': { run: takePrepared },
  'review.sets': { run: sets, read: true },
  'review.close': { run: close },
  'review.answer': { run: answer },
  'review.warm_ups': { run: (ctx, request) => warmUps(ctx.records, ctx.plan, request), read: true },
  'review.dismiss_warm_up': { run: dismissWarmUp },
};
