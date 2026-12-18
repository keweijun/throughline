// The prompt additions of the Python host's features beyond a lesson's (throughline/server/features.py Questions,
// Practice and Memory; server/drills.py; server/key_points.py; Preparation for its own turns), and the prompts of the
// channels that are not teaching turns. They read the course through the operations Python's features call, by name
// (`op`), inside the caller's read, so each one is the Python code line for line.

import type { Doc } from '../db/record';
import type { Records } from '../course/records';
import type { Plan } from '../course/operations';
import { Prompt } from '../model/runner';
import { runOp } from '../ops/registry';
import { DRILL_BLOCK, NOTES } from './reply';
import * as R from './requests';
import * as W from './wording';
import { STEP_BLOCK, base, instructions } from './prompts';

export type Reader = { r: Records; plan: Plan; folder: string };
const op = ({ r, plan, folder }: Reader, request: Doc) => runOp(r, plan, folder, request) as Doc;
const list = <T = Doc>(value: unknown) => (value ?? []) as T[];

export function practiceJob(reader: Reader, id: string): Doc | null {
  return list(op(reader, { op: 'practice.list' }).jobs).find((j) => j.id === id) ?? null;
}

// ---- side questions (Questions) ----

function branchFor(reader: Reader, turn: Doc): Doc | null {
  return (
    list(op(reader, { op: 'branch.list' }).branches).find((b) =>
      [b.turn_id, b.supplement_turn_id, ...list(b.replies).map((x) => x.turn_id)].includes(turn.id),
    ) ?? null
  );
}

/** Questions._asked: the question or follow-up a turn answers; a supplement answers neither. */
function asked(branch: Doc, turn: Doc): Doc {
  if (turn.id === branch.turn_id) return branch;
  return list(branch.replies).find((x) => x.turn_id === turn.id) ?? {};
}

export function questions(reader: Reader, turn: Doc): string {
  let branch = branchFor(reader, turn);
  if (!branch) return '';
  const snapshotBranch = ((turn.prompt_snapshot as Doc | undefined) ?? {}).branch as Doc | undefined;
  branch = snapshotBranch || branch;
  const mainText = branch.main_turn_id ? ((op(reader, { op: 'stream.read', id: branch.main_turn_id }).turn as Doc).text as string) : null;
  const common = R.questionContext(branch, mainText, snapshotBranch !== undefined && snapshotBranch !== null);
  const id = turn.id as string;
  if (id.startsWith('reply:')) return common + W.QUESTION_FOLLOWUP + R.described(list(asked(branch, turn).images).length, 'this follow-up');
  if (id === branch.supplement_turn_id) return common + W.SUPPLEMENT;
  return common + R.questionProtocol((turn.language as string) ?? 'en') + R.described(list(branch.images).length, 'this question');
}

/** Questions.images: the files of the images the learner attached to the question a turn answers. */
export function questionImages(reader: Reader, turn: Doc): string[] {
  if (turn.channel !== 'sidequestion') return [];
  const branch = branchFor(reader, turn);
  return branch ? list<string>(asked(branch, turn).images).map((name) => `${reader.folder}/answer_images/${name}`) : [];
}

// ---- practice ----

function sources(reader: Reader, refs: unknown): unknown {
  return op(reader, { op: 'source.units', refs }).sources;
}

const HIDDEN = ['replaced', 'retired'];
const sectionExercise = (t: Doc) => ['source', 'self_created'].includes(t.origin as string);

export function practice(reader: Reader, turn: Doc, context: Doc): string {
  const state = op(reader, { op: 'practice.list' });
  const job = list(state.jobs).find((j) => j.id === turn.id);
  if (!job) return '';
  const tasks = list(state.tasks);
  if (job.purpose) return retrieval(reader, job, context, tasks);
  if (job.action === 'generate') {
    // Exercise refs need not be included in the lesson links.
    const exercise = sources(reader, (context.concept as Doc).exercises ?? []);
    if (!['note', 'replaces', 'variant_of'].some((k) => k in job)) return R.practiceGenerate(exercise);
    const byId = new Map(tasks.map((t) => [t.id as string, t]));
    const replaces = list<string>(job.replaces);
    const kept = tasks
      .filter((t) => t.concept_id === job.concept_id && sectionExercise(t) && ![...HIDDEN, 'skipped'].includes(t.status as string) && !replaces.includes(t.id as string))
      .map((t) => t.question);
    return R.differentExercises(
      exercise,
      job.note ?? null,
      replaces.filter((i) => byId.has(i)).map((i) => byId.get(i)!.question),
      kept,
      byId.get(job.variant_of as string)?.question ?? null,
    );
  }
  const task = tasks.find((t) => t.id === job.task_id)!;
  if (job.action === 'ask') return R.practiceAsk(task, sources(reader, task.source_refs), job.question as string, list(job.images).length);
  return R.practiceFeedback(job.action as string, task, sources(reader, task.source_refs), job.answer ?? null, list(job.images).length);
}

function retrieval(reader: Reader, job: Doc, context: Doc, tasks: Doc[]): string {
  const model = op(reader, { op: 'curriculum.view' });
  const titles = new Map(list(model.concepts).map((c) => [c.id as string, c.title]));
  if (job.purpose === 'review') {
    const value = list(op(reader, { op: 'review.sets' }).sets).find((s) => s.id === job.set_id) ?? {};
    const found = op(reader, { op: 'review.context', set_id: job.set_id ?? null });
    // Source excerpts keep a narrow review close to what was taught; a wide one relies on the lesson plans.
    const excerpts: Doc[] = [];
    if (list(found.sections).length <= (W.REVIEW_EXCERPT_SECTIONS as number)) {
      const concepts = new Map(list(model.concepts).map((c) => [c.id as string, c]));
      for (const section of list(found.sections)) {
        const refs = list((concepts.get(section.id as string) ?? {}).links).slice(0, W.REVIEW_EXCERPT_UNITS as number);
        const text = refs.length ? list(sources(reader, refs)).map((s) => ((s.unit as Doc).text as string) || '').join('\n') : '';
        if (text.trim()) excerpts.push({ section: section.id, text: [...text].slice(0, W.REVIEW_EXCERPT_CHARS as number).join('') });
      }
    }
    return R.reviewSet(value, found, excerpts);
  }
  const chapter = list(model.chapters).find((c) => c.id === job.chapter_id) ?? (context.chapter as Doc);
  const tested = new Set(list<string>(chapter.concept_ids));
  const earlierIds = list<string>(job.earlier);
  const earlier = new Map(tasks.filter((t) => earlierIds.includes(t.id as string)).map((t) => [t.id as string, t]));
  const again = earlierIds
    .filter((i) => earlier.has(i))
    .map((i) => ({ section: titles.get(earlier.get(i)!.concept_id as string) ?? earlier.get(i)!.concept_id, question: earlier.get(i)!.question }));
  const seen = tasks
    .filter((t) => !earlier.has(t.id as string) && [t.concept_id, ...list(t.tests_concept_ids)].some((c) => tested.has(c as string)))
    .map((t) => t.question);
  // New questions test only sections the learner has studied, however much of the chapter remains.
  const sections = list<string>(op(reader, { op: 'practice.quiz_sections', chapter_id: chapter.id }).sections).map((cid) => ({ id: cid, title: titles.get(cid) ?? cid }));
  return R.chapterQuiz(chapter, sections, seen, again);
}

export function practiceImages(reader: Reader, turn: Doc): string[] {
  const job = turn.channel === 'practice' ? practiceJob(reader, turn.id as string) : null;
  return list<string>(job?.images).map((name) => `${reader.folder}/answer_images/${name}`);
}

// ---- memory (for every channel; the lesson's note is in prompts.ts) ----

export function memory(reader: Reader, turn: Doc): string {
  if (['mainline', 'prepared_step', 'sidequestion'].includes(turn.channel as string)) return memoryNote(false);
  const job = turn.channel === 'practice' ? practiceJob(reader, turn.id as string) : null;
  // A request for different exercises with the learner's note may suggest how they like to practise (ADR 0011).
  if (job && (job.action !== 'generate' || job.note)) return memoryNote(true);
  return ['practice', 'preparation'].includes(turn.channel as string) ? W.MEMORY_USE : '';
}

export function memoryNote(jsonReply: boolean): string {
  if (jsonReply) return W.MEMORY_USE + '\nAdd a "memory" field to the JSON object: ' + W.MEMORY_FIELDS + '. ' + W.MEMORY_RULES;
  return (
    W.MEMORY_USE +
    '\nEnd the reply with one memory note, <course-memory>' +
    W.MEMORY_FIELDS +
    '</course-memory>, after the text and after any other block. ' +
    'The host records it and hides it from the learner, so do not mention it. ' +
    W.MEMORY_RULES
  );
}

export function memoryRequestPrompt(reader: Reader, turn: Doc): Prompt {
  const record = list(op(reader, { op: 'memory.requests' }).requests).find((x) => x.turn_id === turn.id)!;
  const preferences = list(op(reader, { op: 'memory.view' }).entries)
    .filter((e) => e.kind === 'preference' && ['confirmed', 'suggested'].includes(e.status as string))
    .map((e) => ({ id: e.id, text: e.text }));
  return new Prompt(null, R.memoryRequest(record.text as string, preferences, (turn.language as string) ?? 'en'));
}

export function consolidationPrompt(reader: Reader, turn: Doc): Prompt {
  const titles = new Map(list(op(reader, { op: 'curriculum.view' }).concepts).map((c) => [c.id as string, c.title as string]));
  const entries = list(op(reader, { op: 'memory.view' }).entries).map((e) => ({
    id: e.id,
    kind: e.kind,
    status: e.status,
    text: e.text,
    section: titles.get(e.concept_id as string) ?? e.concept_id,
  }));
  return new Prompt(null, R.memoryConsolidation(titles.get(turn.concept_id as string) ?? (turn.concept_id as string), entries));
}

// ---- preparation's own turn ----

export function preparationTask(reader: Reader, turn: Doc): string {
  const job = list(op(reader, { op: 'preparation.view' }).jobs).find((j) => j.id === turn.id)!;
  return R.preparationTask((job.snapshot as Doc).context);
}

// ---- key points and chapter sheet jobs (server/key_points.py job_prompt) ----

const KEY_POINT_FIELDS = ['statement', 'holds_when', 'common_mistake'];

/** KeyPoints._current_turns: the completed turns of a section's current lesson, oldest first. */
export function currentTurns(reader: Reader, conceptId: string): Doc[] {
  const lessons = list(op(reader, { op: 'lesson.list', concept_id: conceptId }).lessons);
  const replaced = new Set<unknown>(lessons.filter((l) => l.replaced_by).flatMap((l) => list(l.steps).map((s) => s.turn_id ?? null)));
  const current = lessons.filter((l) => !l.replaced_by);
  const since = lessons.some((l) => l.replaced_by) ? Math.max(0, ...current.map((l) => l.created_at as number)) : 0;
  const stepped = new Set<unknown>(current.flatMap((l) => list(l.steps).map((s) => s.turn_id ?? null)));
  const turns = list(op(reader, { op: 'stream.summaries', brief: true }).turns);
  return turns
    .filter(
      (t) =>
        t.channel === 'mainline' &&
        t.status === 'completed' &&
        t.concept_id === conceptId &&
        !t.chapter_id &&
        !replaced.has(t.id) &&
        (stepped.has(t.id) || (t.started_at as number) >= since),
    )
    .sort((a, b) => (a.started_at as number) - (b.started_at as number));
}

/** KeyPoints._lessons_taught: the section's current lesson, as [turn id, text without its notes or step block]. */
export function lessonsTaught(reader: Reader, conceptId: string): [string, string][] {
  return currentTurns(reader, conceptId).map((brief) => {
    const text = ((op(reader, { op: 'stream.read', id: brief.id }).turn as Doc).final_text as string) || '';
    return [brief.id as string, text.replace(STEP_BLOCK, '').replace(NOTES, '').trim()];
  });
}

function currentPoints(reader: Reader, conceptId: string): [Doc[] | null, string[] | null] {
  const current = op(reader, { op: 'key_points.view', concept_id: conceptId }).key_points as Doc | null;
  if (!current) return [null, null];
  const points = list(current.points).map((p) => Object.fromEntries(KEY_POINT_FIELDS.filter((k) => k in p).map((k) => [k, p[k]])));
  const requests = list(current.requests).map((x) => x.text as string);
  return [points, requests.length ? requests : null];
}

export function keyPointsJobPrompt(reader: Reader, turn: Doc): Prompt {
  let text: string;
  if (turn.channel === 'key_points') {
    const concept = list(op(reader, { op: 'curriculum.view' }).concepts).find((c) => c.id === turn.concept_id)!;
    const taught = lessonsTaught(reader, turn.concept_id as string).map(([, t], i) => ({ lesson: i + 1, text: t }));
    const [, askedFor] = currentPoints(reader, turn.concept_id as string);
    text = R.keyPointsBackfill(concept.title as string, taught, 12, askedFor);
  } else {
    const model = op(reader, { op: 'curriculum.view' });
    const chapter = list(model.chapters).find((c) => c.id === turn.chapter_id)!;
    const titles = new Map(list(model.concepts).map((c) => [c.id as string, c.title]));
    const found = new Map(list(op(reader, { op: 'key_points.view' }).key_points).map((v) => [v.concept_id as string, v]));
    const sections = list<string>(chapter.concept_ids)
      .filter((cid) => found.has(cid))
      .map((cid) => ({ section: titles.get(cid) ?? cid, key_points: list(found.get(cid)!.points).map((p) => p.statement) }));
    text = R.chapterSheet(chapter, sections);
  }
  return new Prompt(instructions(turn), base(turn) + '\n' + text);
}

// ---- drills (server/drills.py) ----

const CONVERSATION = 12;
const OPEN_MISTAKES = 12;
const CHAPTER_EXERCISES = 8;
const EXERCISE_TEXT = 600;

export function drillOwner(reader: Reader, turnId: string): Doc | null {
  return list(op(reader, { op: 'drill.list' }).sessions).find((s) => list<string>(s.turn_ids).includes(turnId)) ?? null;
}

/** Drills._outcome */
export function drillOutcome(task: Doc): string {
  if (task.answer) return (task.answer as Doc).correct ? 'right' : 'missed';
  const assessed = list(task.history).filter((h) => h.action === 'assess');
  if (!assessed.length) return 'unanswered';
  const last = assessed[assessed.length - 1];
  return last.outcome === 'passed' ? 'right' : 'missed: ' + [...((last.feedback as string) || '')].slice(0, 400).join('');
}

function scopeData(reader: Reader, session: Doc): Doc[] {
  const titles = new Map(list(op(reader, { op: 'curriculum.view' }).concepts).map((c) => [c.id as string, c.title]));
  const points = new Map(list(op(reader, { op: 'key_points.view' }).key_points).map((v) => [v.concept_id as string, list(v.points)]));
  return list<string>(session.sections).map((cid) => ({
    id: cid,
    title: titles.get(cid) ?? cid,
    key_points: (points.get(cid) ?? []).map((p) => Object.fromEntries(KEY_POINT_FIELDS.filter((k) => k in p).map((k) => [k, p[k]]))),
  }));
}

function reviewState(reader: Reader, session: Doc): Doc {
  const covered = new Set(list<string>(session.sections));
  const context = op(reader, { op: 'review.context', sections: session.sections });
  const mistakes = list(op(reader, { op: 'mistakes.list' }).entries)
    .filter((m) => !m.right_at && list<string>(m.concept_ids).some((c) => covered.has(c)))
    .map((m) => Object.fromEntries(['kind', 'concept_ids', 'question', 'part', 'idea', 'answer', 'feedback', 'chosen'].filter((k) => truthy(m[k])).map((k) => [k, m[k]])));
  // Ideas the learner keeps getting wrong, which telling confusable ideas apart starts from (course memory, ADR 0010).
  const difficulties = list(op(reader, { op: 'memory.view' }).entries)
    .filter((e) => e.kind === 'difficulty' && e.status === 'active' && (!e.concept_id || covered.has(e.concept_id as string)))
    .map((e) => e.text);
  const state: Doc = { sections: context.sections, open_mistakes: mistakes.slice(0, OPEN_MISTAKES), difficulties, earlier_review_questions: context.earlier };
  if (session.kind === 'chapter') state.chapter_exercises = chapterExercises(reader, covered);
  return state;
}

const truthy = (v: unknown) => (Array.isArray(v) ? v.length > 0 : typeof v === 'object' && v !== null ? Object.keys(v).length > 0 : !!v);

function chapterExercises(reader: Reader, covered: Set<string>): Doc[] {
  const tasks = list(op(reader, { op: 'practice.list' }).tasks).filter(
    (t) => covered.has(t.concept_id as string) && !['review', 'chapter_quiz'].includes(t.origin as string) && !HIDDEN.includes(t.status as string) && t.question,
  );
  const rank: Record<string, number> = { missed: 0, right: 1, unanswered: 2 };
  const found = tasks.map((t) => [drillOutcome(t), t] as const);
  found.sort((a, b) => rank[a[0].split(':')[0]] - rank[b[0].split(':')[0]]);
  return found
    .slice(0, CHAPTER_EXERCISES)
    .map(([outcome, t]) => ({ concept_id: t.concept_id, question: [...(t.question as string)].slice(0, EXERCISE_TEXT).join(''), outcome: outcome.split(':')[0] }));
}

function conversation(reader: Reader, session: Doc, current: string): Doc[] {
  // Review.state's tasks: review questions, drill sessions' included, but not those of a prepared set never asked for.
  const hidden = new Set(list(op(reader, { op: 'review.sets' }).sets).filter((x) => x.prepared).map((x) => x.id));
  const tasks = new Map(
    list(op(reader, { op: 'practice.list' }).tasks)
      .filter((t) => t.origin === 'review' && !hidden.has(t.set_id ?? null))
      .map((t) => [t.id as string, t]),
  );
  const taskIds = list<string>(session.task_ids);
  const number = new Map(taskIds.map((id, i) => [id, i + 1]));
  const sent = new Set(list(op(reader, { op: 'handoff.list' }).handoffs).map((h) => h.id));
  const questionsOf = (prefix: string) =>
    taskIds
      .filter((i) => i.startsWith(prefix) && tasks.has(i))
      .map((i) => ({ number: number.get(i), question: tasks.get(i)!.question, kind: tasks.get(i)!.kind ?? 'apply', outcome: drillOutcome(tasks.get(i)!) }));
  const found: Doc[] = [];
  const written = questionsOf(session.id + ':written:');
  if (written.length) found.push({ written_in_studio: session.title ?? '', questions: written });
  const turnIds = list<string>(session.turn_ids);
  const earlier = turnIds.includes(current) ? turnIds.slice(0, turnIds.indexOf(current)) : turnIds;
  for (const turnId of earlier.slice(-CONVERSATION)) {
    const turn = op(reader, { op: 'stream.read', id: turnId }).turn as Doc;
    const offered = ((session.handoffs as Doc | undefined) ?? {})[turnId] as Doc | undefined;
    found.push({
      learner: turn.prompt === R.drillStart(session.way as string | undefined) ? '' : turn.prompt,
      teacher: ((turn.final_text as string) || '').replace(DRILL_BLOCK, '').trim(),
      ...(offered ? { offered_to_studio: offered.label, sent_to_studio: sent.has('drill:' + turnId) } : {}),
      questions: questionsOf(turnId + ':'),
    });
  }
  return found;
}

export function drillPrompt(reader: Reader, turn: Doc): Prompt {
  const session = drillOwner(reader, turn.id as string);
  if (!session) throw Object.assign(new Error('This drill turn has no session'), { code: 'unknown_session' });
  const language = (turn.language as string) ?? 'en';
  let title: string | null = null;
  if (session.kind === 'warm_up')
    title = (list(op(reader, { op: 'curriculum.view' }).concepts).find((c) => c.id === session.concept_id)?.title as string | undefined) ?? null;
  const instructionsText = R.drillInstructions(language, scopeData(reader, session), session.kind as string, title, (session.way as string | undefined) ?? null);
  return new Prompt(instructionsText, R.drillRequest(reviewState(reader, session), conversation(reader, session, turn.id as string), turn.prompt as string));
}

/** Drills.fast: whether a turn belongs to a drill, its own or the assessment of an answer to one of its questions. */
export function drillFast(reader: Reader, turn: Doc): boolean {
  if (turn.channel === 'drill') return true;
  if (turn.channel !== 'practice') return false;
  const job = practiceJob(reader, turn.id as string);
  if (!job || !job.task_id) return false;
  const task = list(op(reader, { op: 'practice.list' }).tasks).find((t) => t.id === job.task_id && t.origin === 'review');
  return !!(task && task.session_id);
}

