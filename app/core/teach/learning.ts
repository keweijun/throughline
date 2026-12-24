// Lane A's host features over the turn engine (throughline/server/features.py Questions, Practice, Memory,
// CourseChanges, Preparation; server/key_points.py; server/drills.py; server/review.py), attached to a Teacher. The
// Teacher keeps the turn lifecycle and the lesson flow (Navigation); this adds what the other features do when a turn
// starts or completes, their learner actions, and the background work the host runs while the learner is idle.
//
// Each method is the Python feature's, calling the same operations by name (`this.op`) in its own transaction, as
// Python's features call `self.operation` one at a time.

import type { Doc } from '../db/record';
import { OperationError } from '../course/records';
import { BACKGROUND, PREPARED_STEP } from '../course/operations';
import type { Teacher } from './teacher';
import { runOp } from '../ops/registry';
import * as F from './features';
import { COURSE_CHANGE, DECISION, DRILL_QUESTIONS, MEMORY_NOTE, POINTS_BLOCK, SHEET_BLOCK, STEP_REPLY, STUDIO_OFFER, parseJson, stripNotes, taggedJson, taggedObject } from './reply';
import { createHash } from 'node:crypto';
import * as W from './wording';

const list = <T = Doc>(value: unknown) => (value ?? []) as T[];
const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const uuid = () => crypto.randomUUID();
const RECOVERY_WINDOW = 3600;
const KEY_POINT_FIELDS = ['statement', 'holds_when', 'common_mistake'];
const REF = ['source_id', 'revision', 'unit_id'];
const JOBS = ['key_points', 'chapter_sheet'];
const PRACTICE_ACTIONS = ['hint', 'steps', 'solution', 'assess', 'ask', 'defer', 'skip'];

/** Returns the error a hook raised as a log line, not a failure of the turn (host.completed logs and goes on). */
function guarded(what: string, body: () => void) {
  try {
    body();
  } catch (error) {
    if (!(error instanceof OperationError)) console.error(`${what} failed`, error);
  }
}

export class Learning {
  /** Write missing key points while idle; tests that count requests turn it off (KeyPoints.ahead). */
  keyPointsAhead = true;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private failures = 0;

  constructor(readonly teacher: Teacher) {
    teacher.afterComplete = (turn) => this.completed(turn);
    teacher.beforeStart = (request) => this.beforeStart(request);
    teacher.extraImages = (turn) => this.teacher.course.read((r, plan) => {
      const reader = { r, plan, folder: this.teacher.course.folder };
      return [...F.questionImages(reader, turn), ...F.practiceImages(reader, turn)];
    });
    teacher.fast = (turn) => this.teacher.course.read((r, plan) => F.drillFast({ r, plan, folder: this.teacher.course.folder }, turn));
    teacher.whenIdle(() => this.wake());
    // Host.__init__: preparation.recover, then the features' recover hooks (questions, memory; navigation's is the
    // teacher's own).
    guarded('Preparation recovery', () => this.write({ op: 'preparation.recover' }));
    this.recoverQuestions();
    this.recoverMemory();
  }

  private get course() {
    return this.teacher.course;
  }

  /** One operation in its own transaction (a read for the operations Python reads). */
  op(request: Doc): Doc {
    return this.course.write((r, plan) => runOp(r, plan, this.course.folder, request) as Doc);
  }
  private write(request: Doc): Doc {
    return this.op(request);
  }
  private read<T>(body: (reader: F.Reader) => T): T {
    return this.course.read((r, plan) => body({ r, plan, folder: this.course.folder }));
  }
  private briefTurns() {
    return this.course.records.briefTurns();
  }

  // ---- starting and completing turns ----

  /** The features' before_start hooks, inside the starting write (key points, preparation). */
  private beforeStart(request: Doc): void {
    if (BACKGROUND.includes((request.channel as string) ?? 'mainline')) return;
    const r = this.course.records;
    if (request.channel !== PREPARED_STEP) this.teacher.yieldFirst();
    for (const turn of r.briefTurns()) {
      // KeyPoints: the learner's own requests go first; a paused job resumes when the host is idle again.
      // Preparation: a running preparation pauses.
      if ((JOBS.includes(turn.channel) || turn.channel === 'preparation') && turn.status === 'running') this.teacher.pauseWithin(turn.id);
    }
    runOp(r, this.course.plan(), this.course.folder, { op: 'preparation.reconcile', brief: true });
  }

  /** Every feature's on_complete after navigation's, in the host's order: key points, questions, practice, drills,
   * preparation (none), builds (lane B's channel handler), course changes, memory. */
  private completed(turn: Doc): void {
    guarded('Key points', () => this.keyPointsCompleted(turn));
    guarded('Questions', () => this.questionsCompleted(turn));
    guarded('Practice', () => this.practiceCompleted(turn));
    guarded('Drills', () => this.drillsCompleted(turn));
    guarded('Course changes', () => this.courseChangesCompleted(turn));
    guarded('Memory', () => this.memoryCompleted(turn));
  }

  // ---- key points (server/key_points.py) ----

  private currentPoints(conceptId: string): Doc | null {
    return (this.op({ op: 'key_points.view', concept_id: conceptId }).key_points as Doc | null) ?? null;
  }

  private sectionRefs(conceptId: string): Doc[] {
    const concept = list(this.op({ op: 'curriculum.view' }).concepts).find((c) => c.id === conceptId) ?? {};
    const found: Doc[] = [];
    for (const field of ['links', 'exercises', 'notations'])
      for (const ref of list(concept[field])) {
        const exact = Object.fromEntries(REF.map((k) => [k, ref[k]]));
        if (!found.some((f) => REF.every((k) => f[k] === exact[k]))) found.push(exact);
      }
    return found;
  }

  /** KeyPoints._points: the teacher's points as key_points.save takes them. */
  private points(conceptId: string, raw: unknown, current: Doc | null, turnOf: (item: Doc) => string | null): unknown[] | null {
    if (!Array.isArray(raw)) return null;
    const refs = new Map(this.sectionRefs(conceptId).map((r) => [JSON.stringify([r.source_id, r.unit_id]), r]));
    const kept = list(current?.points);
    const out: unknown[] = [];
    for (const item of raw) {
      if (!isDoc(item)) {
        out.push(item); // refused as a whole by key_points.save
        continue;
      }
      const index = item.kept;
      if (typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < kept.length) {
        out.push(kept[index]);
        continue;
      }
      const point: Doc = Object.fromEntries(KEY_POINT_FIELDS.filter((k) => k in item).map((k) => [k, item[k]]));
      const taught = turnOf(item);
      if (taught) point.turn_id = taught;
      const cited = Array.isArray(item.sources) ? item.sources : [];
      const keys = [...new Set(cited.filter(isDoc).map((s) => JSON.stringify([s.source_id ?? null, s.unit_id ?? null])))];
      point.source_refs = keys.filter((k) => refs.has(k)).map((k) => refs.get(k));
      out.push(point);
    }
    return out;
  }

  private savePoints(conceptId: string, turnId: string, origin: string, points: unknown[] | null) {
    if (points === null) return;
    guarded('Key points save', () => this.write({ op: 'key_points.save', concept_id: conceptId, turn_id: turnId, origin, points }));
  }

  private keyPointsCompleted(turn: Doc): void {
    if (turn.channel === 'key_points') return this.finishBackfill(turn);
    if (turn.channel === 'chapter_sheet') return this.finishSheet(turn);
    if (turn.channel !== 'mainline' || (turn.id as string).startsWith('recap:') || turn.chapter_id) return;
    const conceptId = turn.concept_id as string;
    const current = this.currentPoints(conceptId);
    const lesson = this.lessonOf(turn.id as string);
    if (lesson) {
      const steps = list(lesson.steps);
      const number = steps.findIndex((s) => s.turn_id === turn.id) + 1;
      if (number < steps.length) return;
      const reply = taggedObject(STEP_REPLY, turn.final_text) ?? {};
      const turns = steps.map((s) => s.turn_id ?? null);
      const stepTurn = (item: Doc) => {
        const step = item.step;
        return typeof step === 'number' && Number.isInteger(step) && step >= 1 && step <= turns.length ? (turns[step - 1] as string) : (turn.id as string);
      };
      return this.savePoints(conceptId, turn.id as string, 'lesson', this.points(conceptId, reply.key_points, current, stepTurn));
    }
    const reply = taggedObject(POINTS_BLOCK, turn.final_text) ?? {};
    this.savePoints(conceptId, turn.id as string, 'lesson', this.points(conceptId, reply.points, current, () => turn.id as string));
  }

  /** Navigation.step_of: the first lesson (by lesson.list order) a turn teaches a step of. */
  private lessonOf(turnId: string): Doc | null {
    return list(this.op({ op: 'lesson.list' }).lessons).find((l) => list(l.steps).some((s) => s.turn_id === turnId)) ?? null;
  }

  private finishBackfill(turn: Doc): void {
    const reply = taggedObject(POINTS_BLOCK, turn.final_text) ?? {};
    const taught = this.read((reader) => F.lessonsTaught(reader, turn.concept_id as string)).map(([id]) => id);
    const lessonTurn = (item: Doc) => {
      const n = item.lesson;
      return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= taught.length ? taught[n - 1] : null;
    };
    const current = this.currentPoints(turn.concept_id as string);
    this.savePoints(turn.concept_id as string, turn.id as string, 'backfill', this.points(turn.concept_id as string, reply.points, current, lessonTurn));
  }

  private sheetBasis(chapter: Doc): string[] {
    return Object.entries(chapter.basis as Doc)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([cid, at]) => `${cid}=${pyFloat(at as number)}`);
  }

  private jobId(kind: string, owner: string, basis: string[]): string {
    return `${kind}:${owner}:${createHash('sha1').update(basis.join('|')).digest('hex').slice(0, 12)}`;
  }

  private finishSheet(turn: Doc): void {
    const reply = taggedObject(SHEET_BLOCK, turn.final_text) ?? {};
    const chapter = list(this.op({ op: 'key_points.pending' }).chapters).find((c) => c.chapter_id === turn.chapter_id);
    if (!chapter || typeof reply.connection !== 'string') return;
    // The paragraph was written from the points the job started with (its id); if they changed since, it is dropped.
    if (turn.id !== this.jobId('chapter-sheet', chapter.chapter_id as string, this.sheetBasis(chapter))) return;
    guarded('Chapter sheet save', () =>
      this.write({ op: 'key_points.save_sheet', chapter_id: chapter.chapter_id, basis: chapter.basis, connection: reply.connection, turn_id: turn.id }),
    );
  }

  /** KeyPoints._start: start, resume or skip a job; a failed or finished one is not tried again for the same input. */
  private startJob(id: string, conceptId: string, channel: string, prompt: string, extra: Doc = {}): Doc | null | false {
    const existing = this.briefTurns().find((t) => t.id === id);
    if (existing) {
      if (['paused', 'interrupted'].includes(existing.status)) return this.teacher.resume(id, uuid());
      return existing.status === 'running' ? null : false;
    }
    return this.teacher.startChannelTurn({ id, concept_id: conceptId, channel, record_user: false, prompt, ...extra });
  }

  /** KeyPoints.idle: one missing section's points, or one chapter sheet, when nothing else runs. */
  idleKeyPoints(): Doc | null {
    const turns = this.briefTurns();
    if (turns.some((t) => t.status === 'running' && t.channel !== 'build')) return null;
    const position = (this.op({ op: 'course.status' }).position as Doc | null) ?? {};
    const current = position.concept_id as string | undefined;
    const teaching = current && list(this.op({ op: 'lesson.list', concept_id: current }).lessons).some((l) => !l.replaced_by && list(l.steps).some((s) => !s.turn_id));
    const pending = this.op({ op: 'key_points.pending', exclude: teaching ? [current] : [] });
    for (const conceptId of list<string>(pending.sections)) {
      const taught = this.read((reader) => F.currentTurns(reader, conceptId)).map((t) => t.id as string);
      const started = this.startJob(this.jobId('key-points', conceptId, [...taught].sort()), conceptId, 'key_points', W.KEY_POINTS_REQUEST);
      if (started !== false) return started;
    }
    const chapters = new Map(list(this.op({ op: 'curriculum.view' }).chapters).map((c) => [c.id as string, c]));
    for (const chapter of list(pending.chapters)) {
      const anchor = list<string>(chapters.get(chapter.chapter_id as string)!.concept_ids).at(-1)!;
      const started = this.startJob(this.jobId('chapter-sheet', chapter.chapter_id as string, this.sheetBasis(chapter)), anchor, 'chapter_sheet', W.CHAPTER_SHEET_REQUEST, {
        chapter_id: chapter.chapter_id,
      });
      if (started !== false) return started;
    }
    return null;
  }

  // ---- side questions (Questions) ----

  ask(body: Doc): Doc {
    const id = (body.id as string) || uuid();
    const mainId = body.main_turn_id as string | undefined;
    if (mainId) {
      const main = this.op({ op: 'stream.read', id: mainId }).turn as Doc;
      if (main.channel !== 'mainline') throw new OperationError('invalid_mainline', 'Expected mainline turn');
    }
    const branch = this.write({ ...body, op: 'branch.begin', id }).branch as Doc;
    if (body.pause === true && branch.main_turn_id) this.teacher.pause(branch.main_turn_id as string);
    const result = this.teacher.startChannelTurn({ id: branch.turn_id, channel: 'sidequestion', concept_id: (branch.restore_point as Doc).concept_id, prompt: branch.question });
    return { branch, ...result };
  }

  reply(questionId: string, body: Doc): Doc {
    const result = this.write({ ...body, op: 'branch.reply', id: questionId, reply_id: (body.id as string) || uuid() });
    const branch = result.branch as Doc;
    const reply = result.reply as Doc;
    const started = this.teacher.startChannelTurn({ id: reply.turn_id, channel: 'sidequestion', concept_id: (branch.restore_point as Doc).concept_id, prompt: reply.question });
    return { ...result, ...started };
  }

  choose(questionId: string, choice: unknown): Doc {
    let branch = this.op({ op: 'branch.read', id: questionId }).branch as Doc;
    if (choice === 'accept' && branch.status === 'suggested') {
      if (JSON.stringify(this.op({ op: 'course.status' }).position) !== JSON.stringify(branch.restore_point)) throw new OperationError('stale_branch', 'Mainline changed');
      if (branch.main_turn_id) this.teacher.pause(branch.main_turn_id as string);
    }
    branch = this.write({ op: 'branch.choose', id: questionId, choice }).branch as Doc;
    if (branch.choice === 'accept')
      this.teacher.startChannelTurn({
        id: branch.supplement_turn_id,
        concept_id: (branch.restore_point as Doc).concept_id,
        channel: 'sidequestion',
        record_user: false,
        prompt: 'Please teach the supplement: ' + ((branch.decision as Doc).supplement_goal as string),
      });
    return { branch };
  }

  returnToMainline(questionId: string): Doc {
    return this.write({ op: 'branch.return', id: questionId });
  }

  private questionsCompleted(turn: Doc): void {
    if (!(turn.id as string).startsWith('branch:')) return;
    const decision = taggedJson(DECISION, stripNotes(turn.final_text));
    if (!isDoc(decision)) return; // the question stays unanswered when the decision is missing
    let branch: Doc;
    try {
      branch = this.write({ op: 'branch.decide', id: (turn.id as string).slice('branch:'.length), decision }).branch as Doc;
    } catch (error) {
      if (error instanceof OperationError) return;
      throw error;
    }
    if (decision.mainline_error === true && branch.main_turn_id) this.teacher.pause(branch.main_turn_id as string);
  }

  /** Questions.recover: a completion saved just before a crash gets its decision, without a model call. */
  private recoverQuestions(): void {
    for (const brief of this.briefTurns())
      if (brief.id.startsWith('branch:') && brief.status === 'completed') guarded('Question recovery', () => this.questionsCompleted(this.op({ op: 'stream.read', id: brief.id }).turn as Doc));
  }

  // ---- practice (Practice) ----

  /** Practice.state: jobs completed just before a crash are recorded first. */
  practiceState(): Doc {
    const listed = this.op({ op: 'practice.list' });
    const unprocessed = list(listed.jobs).filter((j) => !j.processed);
    for (const job of unprocessed) guarded(`Practice job ${job.id}`, () => this.write({ op: 'practice.complete', id: job.id }));
    return unprocessed.length ? this.op({ op: 'practice.list' }) : listed;
  }

  private launchPractice(conceptId: string, action: string, options: { task?: Doc; answer?: unknown; purpose?: string; chapterId?: string; question?: unknown; images?: unknown[]; request?: Doc } = {}): Doc {
    const { task, answer, purpose, chapterId, question, images, request } = options;
    const jobs = list(this.practiceState().jobs);
    const running = new Set(this.briefTurns().filter((t) => t.status === 'running').map((t) => t.id));
    for (const job of jobs) {
      if (!running.has(job.id as string)) continue;
      // Review sets are independent of each other, so one being written never holds up another.
      if (task ? job.task_id === task.id : job.concept_id === conceptId && job.action === 'generate' && (job.purpose ?? null) === (purpose ?? null) && purpose !== 'review')
        throw new OperationError('practice_busy', 'Wait for the current practice request to finish');
    }
    const id = 'practice-' + uuid();
    const job: Doc = { id, concept_id: conceptId, action, ...(request ?? {}) };
    if (purpose) job.purpose = purpose;
    if (chapterId) job.chapter_id = chapterId;
    if (task) job.task_id = task.id;
    if ((answer !== undefined && answer !== null) || (images && images.length)) {
      if (typeof (answer ?? '') !== 'string' || !(((answer as string) ?? '').trim() || (images && images.length))) throw new OperationError('empty_answer', 'Enter your reasoning or answer first');
      job.answer = answer ?? '';
      if (images && images.length) job.images = [...images];
    }
    if (action === 'ask') {
      if (typeof question !== 'string' || !question.trim()) throw new OperationError('empty_question', 'Enter your question first');
      job.question = question;
      if (images && images.length) job.images = [...images];
    }
    this.write({ op: 'practice.job', job });
    return this.teacher.startChannelTurn({ id, concept_id: conceptId, channel: 'practice', record_user: false, prompt: W.PRACTICE_REQUEST });
  }

  generate(conceptId: string): Doc {
    // Retrieval questions and a chapter's quiz anchored here are not the section's own exercises.
    const existing = list(this.practiceState().tasks).filter(
      (t) => t.concept_id === conceptId && !['review', 'chapter_quiz'].includes(t.origin as string) && !t.chapter_id && !['replaced', 'retired'].includes(t.status as string),
    );
    if (existing.length) return { tasks: existing };
    return this.launchPractice(conceptId, 'generate');
  }

  private note(note: unknown): Doc {
    if (note !== undefined && note !== null && typeof note !== 'string') throw new OperationError('invalid_request', 'note must be text');
    return typeof note === 'string' && note.trim() ? { note: note.trim() } : {};
  }

  replace(conceptId: string, note?: unknown): Doc {
    const replaces = list(this.practiceState().tasks)
      .filter((t) => t.concept_id === conceptId && t.origin === 'self_created' && t.status === 'pending' && !list(t.history).length && !t.chapter_id)
      .map((t) => t.id);
    return this.launchPractice(conceptId, 'generate', { request: { ...(replaces.length ? { replaces } : {}), ...this.note(note) } });
  }

  act(taskId: string, action: string, body: { answer?: unknown; question?: unknown; reason?: unknown; images?: unknown[]; note?: unknown } = {}): Doc {
    const task = list(this.practiceState().tasks).find((t) => t.id === taskId);
    if (!task) throw new OperationError('unknown_exercise', 'Unknown exercise');
    if (action === 'variant') {
      if (!['source', 'self_created'].includes(task.origin as string)) throw new OperationError('invalid_action', 'Only a section exercise has variants');
      return this.launchPractice(task.concept_id as string, 'generate', { request: { variant_of: task.id, ...this.note(body.note) } });
    }
    if (!PRACTICE_ACTIONS.includes(action)) throw new OperationError('invalid_action', 'Unknown practice action');
    if (task.kind === 'recall') throw new OperationError('invalid_action', 'A recall question is answered by choosing an option');
    if (action === 'defer' && task.origin === 'review') throw new OperationError('invalid_action', 'A review question is not set aside; it can simply stay unanswered');
    if (action === 'defer' && task.origin === 'chapter_quiz')
      throw new OperationError('invalid_action', 'A chapter quiz question is optional; leave it unanswered instead of setting it aside');
    if (action === 'skip' && !['source', 'self_created'].includes(task.origin as string))
      throw new OperationError('invalid_action', 'Only a section exercise can be skipped; a review or quiz question can simply stay unanswered');
    if (action === 'defer' || action === 'skip') {
      const request: Doc = { op: 'practice.' + action, id: taskId };
      if (action === 'skip' && body.reason !== undefined && body.reason !== null) request.reason = body.reason;
      return this.write(request);
    }
    return this.launchPractice(this.assessedSection(task), action, {
      task,
      answer: action === 'assess' ? body.answer : undefined,
      question: action === 'ask' ? body.question : undefined,
      images: ['assess', 'ask'].includes(action) ? body.images : undefined,
    });
  }

  stopPractice(jobId: string): Doc {
    const job = list(this.op({ op: 'practice.list' }).jobs).find((j) => j.id === jobId);
    if (!job || !job.task_id) throw new OperationError('unknown_job', 'Unknown practice request');
    try {
      this.teacher.pause(jobId);
    } catch (error) {
      if (!(error instanceof OperationError) || error.code !== 'unknown_turn') throw error;
    }
    return this.write({ op: 'practice.withdraw', id: jobId });
  }

  /** Practice._assessed_section */
  private assessedSection(task: Doc): string {
    const tested = list<string>(task.tests_concept_ids);
    if (task.origin === 'chapter_quiz' && tested.length && list<string>(this.op({ op: 'curriculum.view' }).route).includes(tested[0])) return tested[0];
    return task.concept_id as string;
  }

  private practiceCompleted(turn: Doc): void {
    this.write({ op: 'practice.complete', id: turn.id });
    // A chapter recap asks for nothing: the chapter quiz is taken on purpose from the chapter page.
    if (turn.channel !== 'mainline' || (turn.id as string).startsWith('recap:')) return;
    const lesson = this.lessonOf(turn.id as string);
    if (lesson) {
      const steps = list(lesson.steps);
      if (steps.findIndex((s) => s.turn_id === turn.id) + 1 < steps.length) return;
    }
    guarded('Practice generation', () => this.generate(turn.concept_id as string));
  }

  // ---- moving between sections (Practice.next_section, _enter, skip_chapter) ----

  private guardMainline(): Doc {
    const session = this.op({ op: 'session.resume' });
    if (session.active_branch || list(this.op({ op: 'branch.list' }).branches).some((b) => b.choice === 'accept' && !b.returned))
      throw new OperationError('active_branch', 'Return to the teaching mainline first');
    return (session.position as Doc | null) ?? {};
  }

  nextSection(conceptId: string, requestId: string): Doc {
    const current = this.guardMainline();
    if (current.concept_id !== undefined && current.concept_id !== null && current.concept_id !== conceptId)
      throw new OperationError('stale_position', 'The current position has changed; refresh the page');
    const target = this.op({ op: 'curriculum.context', concept_id: conceptId }).next_concept_id as string | null;
    if (!target) return { finished: true };
    return this.enter(target, requestId, true);
  }

  skipChapter(chapterId: string, requestId: string): Doc {
    const position = this.guardMainline();
    const model = this.op({ op: 'curriculum.view' });
    const chapter = list(model.chapters).find((c) => c.id === chapterId);
    const route = list<string>(model.route);
    const current = (position.concept_id as string | undefined) ?? route[0];
    if (!chapter || !list<string>(chapter.concept_ids).includes(current)) throw new OperationError('stale_position', 'Skip the chapter you are studying; refresh the page');
    const end = route.indexOf(list<string>(chapter.concept_ids).at(-1)!);
    if (end + 1 >= route.length) throw new OperationError('no_next_chapter', 'No later chapter is built yet');
    return this.enter(route[end + 1], requestId, true);
  }

  /** Practice.enter / _enter: the teacher moves the position; leaving a section consolidates its memory. */
  enter(conceptId: string, requestId: string, guarded_ = false): Doc {
    const left = ((this.op({ op: 'course.status' }).position as Doc | null) ?? {}).concept_id as string | undefined;
    const result = this.teacher.enterSection(conceptId, requestId, guarded_);
    if (!result.replayed && left && left !== conceptId) this.consolidate(left);
    return result;
  }

  // ---- drills (server/drills.py) ----

  startDrill(body: Doc): Doc {
    const request: Doc = { id: (body.id as string) || 'drill-' + uuid(), kind: body.kind || 'drill' };
    for (const key of ['scope', 'chapter_id', 'concept_id', 'way']) if (body[key]) request[key] = body[key];
    const session = this.write({ op: 'drill.create', ...request }).session as Doc;
    if (list(session.turn_ids).length) return { session: this.drillSession(session.id as string) };
    return this.sendDrill(session.id as string, body.message, body.turn_id as string | undefined);
  }

  private drillSession(id: string): Doc {
    const found = list(this.op({ op: 'drill.list' }).sessions).find((s) => s.id === id);
    if (!found) throw new OperationError('unknown_session', id);
    return found;
  }

  sendDrill(sessionId: string, message?: unknown, turnId?: string): Doc {
    const session = this.drillSession(sessionId);
    if (turnId && list<string>(session.turn_ids).includes(turnId)) return { session };
    const turns = new Map(this.briefTurns().map((t) => [t.id, t]));
    if (list<string>(session.turn_ids).some((t) => turns.get(t)?.status === 'running')) throw new OperationError('drill_busy', 'Wait for the teacher to finish replying');
    const text = typeof message === 'string' ? message.trim() : '';
    const id = turnId || 'drill-turn-' + uuid();
    this.write({ op: 'drill.add_turn', id: sessionId, turn_id: id, message: text });
    // The learner's own words are teaching interactions, as a lesson request is; More questions is not.
    this.teacher.startChannelTurn({
      id,
      concept_id: list<string>(session.sections)[0],
      channel: 'drill',
      record_user: !!text,
      prompt: text || (session.way === 'walkthrough' ? W.WALKTHROUGH_START : W.DRILL_START),
    });
    return { session: this.drillSession(sessionId) };
  }

  private drillsCompleted(turn: Doc): void {
    if (turn.channel !== 'drill') return;
    const session = this.read((reader) => F.drillOwner(reader, turn.id as string));
    if (!session) return;
    const reply = taggedJson(DRILL_QUESTIONS, turn.final_text);
    if (isDoc(reply) && list(reply.questions).length)
      guarded('Drill questions', () => this.write({ op: 'drill.questions', id: session.id, turn_id: turn.id, questions: reply.questions }));
    const offer = taggedJson(STUDIO_OFFER, turn.final_text);
    if (isDoc(offer)) guarded('Drill offer', () => this.write({ op: 'drill.offer', id: session.id, turn_id: turn.id, label: offer.label ?? null, request: offer.request ?? null }));
  }

  // ---- review (server/review.py) ----

  answerReview(taskId: string, choice: unknown): Doc {
    return this.write({ op: 'review.answer', task_id: taskId, choice });
  }

  dismissWarmUp(conceptId: string): Doc {
    return this.write({ op: 'review.dismiss_warm_up', concept_id: conceptId });
  }

  // ---- course changes ----

  private courseChangesCompleted(turn: Doc): void {
    if (!['mainline', 'sidequestion'].includes(turn.channel as string)) return;
    const note = taggedJson(COURSE_CHANGE, turn.final_text);
    if (!isDoc(note) || typeof note.request !== 'string') return;
    this.write({ op: 'course_change.suggest', turn_id: turn.id, concept_id: turn.concept_id, request: note.request });
  }

  resolveChange(id: string, status: unknown): Doc {
    return this.write({ op: 'course_change.resolve', id, status });
  }

  // ---- memory (Memory) ----

  /** Memory.consolidate: once per section left, never in the learner's way. */
  consolidate(conceptId: string): Doc {
    if (!list(this.op({ op: 'memory.view' }).entries).length) return { created: false };
    try {
      return this.teacher.startChannelTurn({ id: 'consolidation-' + conceptId, concept_id: conceptId, channel: 'consolidation', record_user: false, prompt: W.CONSOLIDATION_REQUEST });
    } catch (error) {
      if (error instanceof OperationError) return { created: false };
      throw error;
    }
  }

  askMemory(id: string, text: unknown, conceptId: string): Doc {
    const record = this.write({ op: 'memory.request', id, text, concept_id: conceptId }).request as Doc;
    this.teacher.startChannelTurn({ id: record.turn_id, concept_id: conceptId, channel: 'memory', record_user: false, prompt: W.MEMORY_REQUEST });
    return record;
  }

  private memoryCompleted(turn: Doc): void {
    if (turn.channel === 'memory') {
      let reply: unknown = null;
      try {
        reply = parseJson(turn.final_text);
      } catch {
        reply = null;
      }
      this.write({ op: 'memory.answer', id: (turn.id as string).replace(/^memory-/, ''), reply });
      return;
    }
    if (turn.channel === 'consolidation') {
      try {
        this.write({ op: 'memory.consolidate', turn_id: turn.id, concept_id: turn.concept_id, reply: parseJson(turn.final_text) });
      } catch {
        // refused whole; memory is unchanged
      }
      return;
    }
    let own: string[];
    let note: unknown;
    if (['mainline', 'sidequestion'].includes(turn.channel as string)) {
      own = ['stream-user:' + turn.id, 'stream:' + turn.id];
      note = taggedJson(MEMORY_NOTE, turn.final_text);
    } else {
      const job = turn.channel === 'practice' ? list(this.op({ op: 'practice.list' }).jobs).find((j) => j.id === turn.id) : null;
      if (!job || (job.action === 'generate' && !job.note) || job.error) return;
      own = ['practice-question:', 'practice-answer:', 'practice-feedback:', 'practice-request:'].map((p) => p + job.id);
      try {
        const parsed = parseJson(turn.final_text);
        note = isDoc(parsed) ? parsed.memory : null;
      } catch {
        note = null;
      }
    }
    if (!isDoc(note)) return;
    this.write({ op: 'memory.note', turn_id: turn.id, concept_id: turn.concept_id, interaction_ids: own, note });
  }

  /** Memory.recover: notes and requests of turns completed just before a crash, without a model call. */
  private recoverMemory(): void {
    const unanswered = new Set(list(this.op({ op: 'memory.requests' }).requests).filter((x) => !('reply' in x) && !('error' in x)).map((x) => x.turn_id));
    const turns = this.briefTurns();
    const lastActive = (t: { started_at: number; revealed_at: number | null }) => Math.max(t.started_at, t.revealed_at || 0);
    const since = Math.max(0, ...turns.map(lastActive)) - RECOVERY_WINDOW;
    const pending = turns.filter(
      (t) => t.status === 'completed' && (unanswered.has(t.id) || (['mainline', 'sidequestion', 'practice'].includes(t.channel) && lastActive(t) >= since)),
    );
    if (pending.some((t) => t.channel === 'practice')) this.practiceState();
    for (const brief of pending) guarded(`Memory recovery of ${brief.id}`, () => this.memoryCompleted(this.op({ op: 'stream.read', id: brief.id }).turn as Doc));
  }

  // ---- preferences (host.set_preferences) ----

  setPreferences(changes: Doc): Doc {
    const result = this.write({ op: 'preferences.save', ...changes });
    const stale = new Set(list(this.op({ op: 'preparation.view', brief: true }).jobs).filter((j) => j.status === 'stale').map((j) => j.id));
    for (const turn of this.briefTurns()) if (stale.has(turn.id) && turn.status === 'running') this.teacher.pause(turn.id);
    return result;
  }

  // ---- background work (Preparation._loop, schedule) ----

  /** Preparation.schedule */
  schedule(retry = false): Doc {
    const stale = new Set(list(this.op({ op: 'preparation.view', brief: true }).jobs).filter((j) => j.status === 'stale').map((j) => j.id));
    for (const turn of this.briefTurns()) if (stale.has(turn.id) && turn.status === 'running') this.teacher.pause(turn.id);
    const turns = this.briefTurns();
    // A paused process can still be shutting down; never start a second preparation process.
    if (turns.some((t) => t.status === 'running' && t.channel !== 'build') || turns.some((t) => t.channel === 'preparation' && this.teacher.workerAlive(t.id)))
      return { scheduled: false, reason: 'foreground_or_worker_active' };
    const values = this.op({ op: 'preparation.view', brief: true });
    const conceptId = values.next_concept_id as string | null;
    if (!conceptId) return { scheduled: false, reason: 'no_next_section' };
    const language = (this.op({ op: 'preferences.view' }).preferences as Doc).language;
    const relevant = list(values.jobs).filter((j) => j.concept_id === conceptId && j.language === language);
    if (relevant.some((j) => j.status === 'ready')) return { scheduled: false, reason: 'ready' };
    // Failed attempts need an explicit retry rather than an unbounded model loop.
    if (relevant.length && relevant[relevant.length - 1].status === 'failed' && !retry) return { scheduled: false, reason: 'failed' };
    const result = this.write({ op: 'preparation.enqueue', id: 'preparation-' + uuid() });
    if (!result.created) return { scheduled: false, reason: 'existing' };
    const job = result.job as Doc;
    try {
      return this.teacher.startChannelTurn({
        id: job.id,
        concept_id: conceptId,
        channel: 'preparation',
        language: (job.snapshot as Doc).language,
        record_user: false,
        prompt: W.PREPARATION_REQUEST,
      });
    } catch (error) {
      this.write({ op: 'preparation.recover' });
      throw error;
    }
  }

  retryPreparation(): Doc {
    return this.schedule(true);
  }

  /** Starts the background loop: the course's first step, preparation, then missing key points, while the learner's own
   * work is idle. */
  start(delay = 500): void {
    this.stopped = false;
    this.timer = setTimeout(() => this.tick(), delay);
  }

  /** Something changed (a turn ended or paused, or the position moved): look for idle work soon. */
  wake(): void {
    if (this.stopped || !this.timer) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.tick(), 0);
  }

  private tick(): void {
    this.timer = null;
    if (this.stopped) return;
    try {
      // A course nobody has started: its first lesson's first step comes before any other background work (ADR 0009).
      this.teacher.prepareFirst();
      const result = this.schedule();
      // With nothing to prepare and nothing running, write missing key points (ADR 0024).
      if (['no_next_section', 'ready', 'failed', 'existing'].includes(result.reason as string) && this.keyPointsAhead) this.idleKeyPoints();
      this.failures = 0;
    } catch (error) {
      // Invalid or changing course sources never block the teacher.
      if (!(error instanceof OperationError)) {
        this.failures += 1;
        console.error('Preparation scheduling failed; retrying', error);
      }
    }
    if (!this.stopped) this.timer = setTimeout(() => this.tick(), Math.min(2000 * 2 ** this.failures, 60000));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

/** Python's repr of a float as `f'{x}'` writes it in a basis key (time.time() values). */
function pyFloat(value: number): string {
  if (Number.isInteger(value)) return value.toFixed(1);
  return String(value);
}

