// The turn engine for lessons: a port of the Python host's turn lifecycle (throughline/server/host.py) and the lesson
// flow of its Navigation feature (start a lesson, Continue, prepared steps, check answers, completion hooks).
//
// Streamed text is published at once as delta events and stored every `persistInterval` (and at the end), as
// stream.events batches; each store updates the turn's live row once, so the live copy carries one change per
// interval, not per delta.

import { pyDumps, type Doc } from '../db/record';
import type { Course } from '../course/course';
import { OperationError } from '../course/records';
import * as ops from '../course/operations';
import type { ModelAccess, ModelEvent, Prompt } from '../model/runner';
import { buildPrompt, missedCheck, preparationUsed, sectionGoal, sendsImages, sourceImages, stepOf } from './prompts';
import { executeOn } from '../ops/registry';
import '../ops/modules';
import * as W from './wording';
import { STEP_REPLY, taggedObject } from './reply';
import { resolveDeferred } from '../ops/teaching';
import { streamResume } from '../ops/streaming';
import { Learning } from './learning';
import { capture } from '../ops/preparation';


type Worker = { controller: AbortController; done: Promise<void>; channel: string };
type Pending = { events: Doc[] };
/** A step started (`launch`: its turn, to run) or revealed (`completed`: its turn, already written to its end). */
type Begun = { result: Doc; launch: Doc | null; completed?: string | null };

/** The hidden turn of the lesson's next step when a course package brought it written (ADR 0020). */
const nextWritten = (lesson: Doc) => ((lesson.steps as Doc[]).find((s) => !s.turn_id)?.written as string | undefined) ?? null;

/** A lesson none of whose steps the learner has seen: its first step is written ahead, or came in a course package. */
const unstarted = (lesson: Doc) => !lesson.replaced_by && !(lesson.steps as Doc[]).some((s) => s.turn_id);

/** A channel served outside the lesson flow (a chapter build, and lane A's background work): its own prompt and its
 * own hook when a turn completes. Registered with `teacher.channel(name, handler)`. */
export type ChannelHandler = {
  prompt(turn: Doc): Prompt;
  completed?(turn: Doc): void;
};

export class Teacher {
  persistInterval = 250;
  /** How long a course's first section must stay unchanged before its first step is written ahead again: while Codex
   * builds a course with the page open, each change would otherwise cost a step. */
  settleMs = 30_000;
  private channels = new Map<string, ChannelHandler>();
  /** Called after any turn ends (completed, failed or paused): background loops start their next piece of work. A
   * single slot kept for lane B's build loop; other listeners use `whenIdle`. */
  onIdle: (() => void) | null = null;
  private idleListeners = new Set<() => void>();
  /** Runs `listener` after any turn ends (host._wake_background). */
  whenIdle(listener: () => void): () => void {
    this.idleListeners.add(listener);
    return () => this.idleListeners.delete(listener);
  }
  /** Hooks a completed turn runs after the ones here (lane A's features); see core/teach/learning.ts. */
  afterComplete: ((turn: Doc) => void) | null = null;
  /** Hooks a turn about to start runs (host features' before_start). */
  beforeStart: ((request: Doc) => void) | null = null;
  /** The images a turn sends beyond source images (side questions, practice answers). */
  extraImages: ((turn: Doc) => string[]) | null = null;
  /** Whether a turn runs on the small, fast model (a drill and its assessments). */
  fast: ((turn: Doc) => boolean) | null = null;

  channel(name: string, handler: ChannelHandler): void {
    this.channels.set(name, handler);
  }

  /** Starts a turn of a registered channel (host.start_turn), launching it once the write commits. */
  startChannelTurn(request: Doc): Doc {
    const created = this.course.write(() => this.startTurn(request));
    if (created.launch) this.launch(created.launch);
    return created.result;
  }

  /** Whether a turn's model call is still running (host.worker_alive). */
  workerAlive(id: string): boolean {
    for (const key of this.workers.keys()) if (key.startsWith(id + '\n')) return true;
    return false;
  }
  private workers = new Map<string, Worker>(); // `${turn}\n${attempt}`
  private pending = new Map<string, Pending>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closing = false;

  constructor(
    readonly course: Course,
    readonly models: ModelAccess,
  ) {
    course.write((r) => ops.streamRecover(r));
    this.recoverReplies();
    // The host's other features (side questions, practice, memory, key points, drills, preparation, course changes),
    // with their recovery after a crash. Their background loop starts with `learning.start()`.
    this.learning = new Learning(this);
  }

  /** Lane A's features over this turn engine (core/teach/learning.ts). */
  readonly learning: Learning;

  // ---- reading a turn (the page's on-demand text) ----

  /** Every published delta of a running attempt not yet stored: a page opening the turn adds these to the stored text. */
  unstored(turnId: string): { attempt: number; sequence: number; text: string }[] {
    const out = [];
    for (const [key, pending] of this.pending) {
      const [id, attempt] = key.split('\n');
      if (id !== turnId) continue;
      for (const e of pending.events) if (e.kind === 'delta') out.push({ attempt: Number(attempt), sequence: e.sequence as number, text: (e.text as string) ?? '' });
    }
    return out;
  }

  // ---- the lesson flow (Navigation) ----

  private ensureSingleMainline(id: string, message: string) {
    for (const other of this.course.records.briefTurns()) if (other.id !== id && other.channel === 'mainline' && other.status === 'running') throw new OperationError('active_turn', message);
  }

  /** host.start_lesson + Navigation.start_lesson: the first lesson of a section is taught in steps; over a taught
   * section, kind "new" starts a New lesson, otherwise the request is another pass. */
  startLesson(body: { id?: string; prompt?: string; kind?: string }): Doc {
    const id = body.id || crypto.randomUUID();
    const prompt = (body.prompt ?? '').trim();
    const created = this.course.write((r, plan): Begun => {
      let position = r.setting<Doc>('position') ?? {};
      if (!position.concept_id) {
        if (!plan.route.length) throw new OperationError('no_route', 'Plan a course route first');
        const first = plan.concepts.find((c) => c.id === plan.route[0])!;
        const chinese = ops.language(r) === 'zh-CN';
        ops.mainlineEnter(r, plan, {
          request_id: crypto.randomUUID(),
          concept_id: first.id,
          goal: sectionGoal(first, chinese),
          next_step: chinese ? '阅读讲解，然后尝试练习' : 'Read the lesson, then try the exercises',
        });
        position = r.setting<Doc>('position')!;
      }
      const conceptId = position.concept_id as string;
      const existing = this.existing(id);
      if (existing) return { result: existing, launch: null };
      // A retried Start that revealed a written step: the step keeps the request's id, its turn has its own.
      const done = r.lessons().flatMap((l) => l.steps as Doc[]).find((s) => s.turn_id && s.request_id === id);
      if (done) return { result: { turn: r.turn(done.turn_id as string), created: false }, launch: null };
      const taught = r.briefTurns().some((t) => t.channel === 'mainline' && t.concept_id === conceptId && !t.chapter_id);
      if (taught && body.kind !== 'new') return this.startTurn({ id, concept_id: conceptId, channel: 'mainline', prompt: prompt || W.DEFAULT_LESSON_REQUEST });
      this.ensureSingleMainline(id, 'Pause the current lesson before starting another');
      // The section's first step may be written already, by a course package (ADR 0020) or ahead of Start (ADR 0009): a
      // plain Start shows it, with no teacher turn. A request of the learner's own gets a new lesson instead.
      if (!taught && !prompt)
        for (const lesson of r.lessons(conceptId).filter(unstarted)) {
          const ready = this.ready(r, plan, lesson);
          if (ready) return this.reveal(r, plan, lesson, ready, id);
        }
      this.dropPrepared(); // before the new lesson begins, so it does not replace one the learner never saw
      const request = prompt || W.STEP_LESSON_REQUEST;
      this.beginLesson(r, plan, id, conceptId, request);
      ops.lessonStep(r, plan, { id, turn_id: id });
      return this.startTurn({ id, concept_id: conceptId, channel: 'mainline', prompt: request });
    });
    return this.begun(created);
  }

  /** lesson.begin for a stepped lesson: its plan starts as the section's title, until step 1's reply plans it. */
  private beginLesson(r: Course['records'], plan: ops.Plan, id: string, conceptId: string, request: string): void {
    const ctx = ops.context(r, plan, conceptId);
    const outline = this.overviewSteps(r, plan, ctx)
      .filter((s): s is string => typeof s === 'string' && !!s.trim())
      .map((s) => s.trim().slice(0, 200))
      .slice(0, ops.MAX_STEPS);
    ops.lessonBegin(r, plan, { id, concept_id: conceptId, request, steps: [((ctx.concept as Doc).title as string).slice(0, 200)], outline });
  }

  /** Shows a hidden turn, a step written ahead or one a course package brought, as the lesson's next step. */
  private reveal(r: Course['records'], plan: ops.Plan, lesson: Doc, turnId: string, requestId: string): Begun {
    ops.lessonStep(r, plan, { id: lesson.id, turn_id: turnId, request_id: requestId });
    const turn = r.turn(turnId)!;
    // A revealed step still being written now streams to the page; one already complete is taught.
    const worker = this.workers.get(`${turn.id}\n${turn.attempt}`);
    if (worker) worker.channel = 'mainline';
    return { result: { turn, created: true, prepared: true }, launch: null, completed: turn.status === 'completed' ? turnId : null };
  }

  /** After the write that started or revealed a step commits: launches its turn, or runs a complete one's hooks. */
  private begun(created: Begun): Doc {
    if (created.launch) this.launch(created.launch);
    if (created.completed) this.completed(created.completed);
    return created.result;
  }

  /** The overview steps the preview shows (Navigation.preview), the fallback plan when the first reply plans none. */
  private overviewSteps(r: Course['records'], _plan: ops.Plan, ctx: Doc): unknown[] {
    const concept = ctx.concept as Doc;
    const overview = typeof concept.overview === 'object' && concept.overview !== null && !Array.isArray(concept.overview) ? (concept.overview as Doc) : {};
    if (Array.isArray(overview.steps) && overview.steps.length) return overview.steps;
    const chinese = ops.language(r) === 'zh-CN';
    const title = concept.title as string;
    return chinese
      ? [`建立对${title}的直观理解`, '弄清关键关系、记号和适用条件', '用例题检验理解，然后做练习']
      : [`Develop an intuitive picture of ${title}`, 'Identify key relationships, notation, and conditions', 'Check understanding with an example, then try exercises'];
  }

  /** Navigation.continue_lesson: teach the next planned step, revealing the one a course package brought written, or the
   * prepared one when its prompt still applies. */
  continueLesson(lessonId: string, body: { id?: string }): Doc {
    const id = body.id || crypto.randomUUID();
    const created = this.course.write((r, plan): Begun => {
      const lesson = r.lesson(lessonId);
      if (!lesson) throw new OperationError('unknown_lesson', lessonId);
      const existing = this.existing(id);
      if (existing) return { result: existing, launch: null };
      if (lesson.replaced_by) throw new OperationError('lesson_replaced', 'A new lesson replaced this one; refresh the page');
      const position = r.setting<Doc>('position') ?? {};
      if (position.concept_id !== lesson.concept_id) throw new OperationError('stale_position', 'This lesson belongs to another section; refresh the page');
      const done = (lesson.steps as Doc[]).find((s) => s.request_id === id);
      if (done) return { result: { turn: r.turn(done.turn_id as string), created: false }, launch: null };
      this.ensureSingleMainline(id, 'Pause the current lesson before starting another');
      const ready = this.ready(r, plan, lesson);
      if (ready) return this.reveal(r, plan, lesson, ready, id);
      this.dropPrepared();
      ops.lessonStep(r, plan, { id: lessonId, turn_id: id });
      return this.startTurn({ id, concept_id: lesson.concept_id as string, channel: 'mainline', prompt: W.STEP_CONTINUE_REQUEST });
    });
    return this.begun(created);
  }

  /** Navigation.answer_check: recorded at once, no model turn; a miss rewrites the prepared step with a repair. */
  answerCheck(lessonId: string, turnId: string, choice: number | 'unsure'): Doc {
    const result = this.course.write((r, plan) => ops.lessonAnswer(r, plan, { id: lessonId, turn_id: turnId, choice }));
    if (result.changed && !result.answer.correct) this.prepare(lessonId);
    return { answer: result.answer, changed: result.changed };
  }

  /** Practice.enter: study any section now. Moving stops a lesson step still being written where the learner was, and
   * writes ahead the next step of an unfinished lesson where they arrive. (The memory consolidation of the section
   * left behind is lane A's.) */
  enterSection(conceptId: string, requestId: string, moving = false): Doc {
    const result = this.course.write((r, plan) => {
      const position = r.setting<Doc>('position') ?? {};
      const active = r.setting<string>('teaching/active_branch');
      if ((active && r.record('sidequestions', active)) || r.list<Doc>('web_branches').some((b) => b.choice === 'accept' && !b.returned))
        throw new OperationError('active_branch', 'Return to the teaching mainline first');
      // Practice.enter checks the route and a retried move; next section and skip chapter (`moving`) go straight on.
      if (!moving) {
        if (!plan.route.includes(conceptId)) throw new OperationError('unknown_concept', 'That section is not on the route');
        if (conceptId === position.concept_id) return { position, replayed: true };
      }
      // Before any position the learner is at the route's first section, so entering it leaves nothing behind.
      if (position.concept_id || conceptId !== plan.route[0]) this.dropPrepared();
      for (const turn of r.briefTurns()) if (turn.channel === 'mainline' && turn.status === 'running') this.stopWorker(turn.id, ops.streamPause(r, turn.id));
      const ctx = ops.context(r, plan, conceptId);
      const chinese = ops.language(r) === 'zh-CN';
      return ops.mainlineEnter(r, plan, {
        request_id: requestId,
        concept_id: conceptId,
        goal: sectionGoal(ctx.concept as Doc, chinese),
        next_step: chinese ? '开始本小节讲解' : 'Begin teaching this section',
        progress: '',
      });
    });
    if (!result.replayed) {
      const unfinished = this.course.records.lessons(conceptId).find((l) => !l.replaced_by && !unstarted(l) && (l.steps as Doc[]).some((s) => !s.turn_id));
      if (unfinished) this.prepare(unfinished.id as string);
    }
    return result;
  }

  private existing(id: string): Doc | null {
    const turn = this.course.records.turn(id);
    if (!turn) return null;
    if (turn.channel !== 'mainline') throw new OperationError('id_conflict', id);
    return { turn, created: false };
  }

  /** The hidden turn Start or Continue shows as the lesson's next step, or null when the teacher has to write it. */
  private ready(r: Course['records'], plan: ops.Plan, lesson: Doc): string | null {
    return nextWritten(lesson) ?? (this.prepared(r, plan, lesson)?.id as string | undefined) ?? null;
  }

  /** The lesson's prepared step when its prompt still applies (Navigation._prepared). A lesson's first step was written
   * from the section's material alone, so it applies while that is unchanged. */
  private prepared(r: Course['records'], plan: ops.Plan, lesson: Doc): Doc | null {
    if (!lesson.prepared) return null;
    const turn = r.turnWithSnapshots(lesson.prepared as string);
    if (!turn) return null;
    const ahead = ((turn.prompt_snapshot as Doc).lesson_step as Doc | undefined) ?? {};
    const taught = (lesson.steps as Doc[]).filter((s) => s.turn_id);
    if (
      turn.channel === ops.PREPARED_STEP &&
      ['running', 'completed'].includes(turn.status as string) &&
      ahead.number === taught.length + 1 &&
      pyDumps(ahead.missed_check ?? null) === pyDumps(taught.length ? missedCheck(taught[taught.length - 1]) : null) &&
      (turn.language ?? 'en') === ops.language(r) &&
      (taught.length || ahead.material === capture(r, plan, lesson.concept_id as string).fingerprint)
    )
      return turn;
    return null;
  }

  /** Navigation.prepare: write the next step ahead while the learner reads the current one. */
  prepare(lessonId: string): string | null {
    if (this.closing) return null;
    this.discardPrepared();
    const started = this.course.write((r, plan) => {
      const lesson = r.lesson(lessonId);
      if (!lesson) return null;
      const steps = lesson.steps as Doc[];
      const taught = steps.filter((s) => s.turn_id);
      const turns = new Map(r.briefTurns().map((t) => [t.id, t]));
      const position = r.setting<Doc>('position') ?? {};
      if (
        !taught.length ||
        taught.length === steps.length ||
        position.concept_id !== lesson.concept_id ||
        lesson.replaced_by ||
        nextWritten(lesson) ||
        turns.get(taught[taught.length - 1].turn_id as string)?.status !== 'completed' ||
        [...turns.values()].some((t) => t.channel === 'mainline' && t.status === 'running')
      )
        return null;
      const id = 'step:' + crypto.randomUUID();
      const launched = this.startTurn({
        id,
        concept_id: lesson.concept_id as string,
        channel: ops.PREPARED_STEP,
        record_user: false,
        prompt: W.STEP_CONTINUE_REQUEST,
        lesson_step: { lesson_id: lesson.id, number: taught.length + 1, missed_check: missedCheck(taught[taught.length - 1]) },
      });
      ops.lessonPrepare(r, lessonId, id);
      return launched.launch;
    });
    if (started) this.launch(started);
    return started ? (started.id as string) : null;
  }

  /** The section whose first step is written before Start: the route's first, while no lesson was taught in the course
   * and the learner has not moved to another section. */
  private firstSection(r: Course['records'], plan: ops.Plan): string | null {
    const first = plan.route[0];
    const position = (r.setting<Doc>('position') ?? {}).concept_id;
    if (!first || (position && position !== first) || r.briefTurns().some((t) => t.channel === 'mainline')) return null;
    return first;
  }

  /** What the first section's material was when last looked at, and since when it has stood still (0: since before the
   * course was opened). */
  private material: { fingerprint: string | null; language: string; since: number } | null = null;

  /** Writes the first step of the course's first lesson ahead, hidden until Start reveals it (ADR 0009). The background
   * loop calls it (learning.ts), so it runs only once someone who may learn has the course open. The lesson it belongs
   * to is an ordinary record none of whose steps has a turn; dropping the step deletes it. */
  prepareFirst(): string | null {
    if (this.closing) return null;
    const look = this.course.read((r, plan) => {
      if (r.briefTurns().some((t) => t.channel === 'mainline')) return null; // the usual case, on every pass of the loop
      const conceptId = this.firstSection(r, plan);
      const hidden = r.lessons().find((l) => l.prepared && unstarted(l));
      return {
        conceptId,
        material: conceptId ? capture(r, plan, conceptId).fingerprint as string : null,
        language: ops.language(r),
        stale: !!hidden && (hidden.concept_id !== conceptId || !this.prepared(r, plan, hidden)),
      };
    });
    if (!look) return null;
    const last = this.material;
    if (!last || last.fingerprint !== look.material)
      this.material = { fingerprint: look.material, language: look.language, since: !last || last.language !== look.language ? 0 : Date.now() };
    if (look.stale) this.discardPrepared();
    const { conceptId, material } = look;
    if (!conceptId || Date.now() - this.material!.since < this.settleMs) return null;
    const started = this.course.write((r, plan) => {
      const turns = r.briefTurns();
      if (r.lessons(conceptId).some((l) => !l.replaced_by)) return null; // written ahead already, or by a course package
      if (turns.some((t) => (t.status === 'running' && t.channel !== 'build') || (t.channel === ops.PREPARED_STEP && this.workerAlive(t.id)))) return null;
      // A failed attempt is not repeated for the same material; Start teaches the step as usual.
      const failed = turns.filter((t) => t.channel === ops.PREPARED_STEP && t.concept_id === conceptId && t.status === 'failed');
      if (failed.some((t) => ((r.turnWithSnapshots(t.id)!.prompt_snapshot as Doc | undefined)?.lesson_step as Doc | undefined)?.material === material)) return null;
      const lessonId = crypto.randomUUID();
      this.beginLesson(r, plan, lessonId, conceptId, W.STEP_LESSON_REQUEST);
      const id = 'step:' + crypto.randomUUID();
      const launched = this.startTurn({
        id,
        concept_id: conceptId,
        channel: ops.PREPARED_STEP,
        record_user: false,
        prompt: W.STEP_LESSON_REQUEST,
        lesson_step: { lesson_id: lessonId, number: 1, missed_check: null, material },
      });
      ops.lessonPrepare(r, lessonId, id);
      return launched.launch;
    });
    if (started) this.launch(started);
    return started ? (started.id as string) : null;
  }

  /** A learner's request goes before a first step still being written ahead: it is dropped, and written again once
   * nothing else runs. Inside the caller's write. */
  yieldFirst(): void {
    const r = this.course.records;
    const running = new Set(r.briefTurns().filter((t) => t.channel === ops.PREPARED_STEP && t.status === 'running').map((t) => t.id));
    if (running.size && r.lessons().some((l) => unstarted(l) && running.has(l.prepared as string))) this.dropPrepared();
  }

  /** Drops every prepared step, stopping any still being written. */
  discardPrepared(): void {
    this.course.write(() => this.dropPrepared());
  }

  /** discardPrepared inside the caller's write: the prepared steps are dropped and paused there, and their workers are
   * told to stop (they stop after the write commits). */
  private dropPrepared(): void {
    const r = this.course.records;
    for (const lesson of r.lessons()) {
      if (!lesson.prepared) continue;
      if (unstarted(lesson)) r.deleteLesson(lesson.id as string); // nothing of it was shown
      else ops.lessonPrepare(r, lesson.id as string, null);
    }
    for (const t of r.briefTurns()) if (t.channel === ops.PREPARED_STEP && t.status === 'running') this.stopWorker(t.id, ops.streamPause(r, t.id));
  }

  // ---- the turn lifecycle (Host) ----

  /** stream.start inside the caller's write; returns the turn to launch once the write commits. */
  private startTurn(request: Doc): { result: Doc; launch: Doc | null } {
    if (this.closing) throw new OperationError('host_closing', 'Learning server is closing');
    const r = this.course.records;
    const plan = this.course.plan();
    if ((request.channel ?? 'mainline') === 'mainline') this.ensureSingleMainline(request.id as string, 'Pause the current lesson before starting another');
    // before_start, in the host's feature order: a mainline request drops prepared steps first (navigation); a
    // learner's request pauses background work and reconciles preparation (key points, preparation).
    if ((request.channel ?? 'mainline') === 'mainline') this.dropPrepared();
    this.beforeStart?.(request);
    const result = ops.streamStart(r, plan, request);
    if (result.created) {
      const used = preparationUsed(r, result.turn);
      if (used) {
        const job = r.all('preparation_jobs').get(used) as Doc;
        if (!('used_by' in job)) r.put('preparation_jobs', used, { ...job, used_by: result.turn.id, used_at: ops.now() });
      }
    }
    return { result, launch: result.created ? result.turn : null };
  }

  /** host.pause_turn inside the caller's write: the turn is paused there and its worker told to stop. A paused lesson
   * drops its prepared steps. */
  pauseWithin(id: string): Doc {
    const turn = ops.streamPause(this.course.records, id);
    this.stopWorker(id, turn);
    if (turn.channel === 'mainline') this.dropPrepared();
    return turn;
  }

  /** host.resume_turn: regenerate an incomplete turn as a new attempt. */
  resume(id: string, requestId: string): Doc {
    if (this.closing) throw new OperationError('host_closing', 'Learning server is closing');
    const created = this.course.write((r, plan) => {
      const previous = r.turnWithSnapshots(id);
      if (!previous) throw new OperationError('unknown_turn', id);
      if (previous.channel === ops.PREPARED_STEP) throw new OperationError('invalid_transition', 'A prepared step that stopped is discarded, not regenerated');
      if (previous.channel === 'mainline' && previous.chapter_id)
        throw new OperationError('recap_retired', 'Chapter recaps are kept to read; the chapter page shows its key points instead');
      if (previous.channel === 'mainline') {
        // A section's lesson is taught at the position, like Continue.
        const position = r.setting<Doc>('position') ?? {};
        if (previous.concept_id !== position.concept_id) throw new OperationError('stale_position', 'This lesson belongs to another section; refresh the page');
        if (stepOf(r, id)[0]?.replaced_by) throw new OperationError('lesson_replaced', 'A new lesson replaced this one; refresh the page');
        this.ensureSingleMainline(id, 'Pause the current lesson before resuming another');
      }
      if (this.workers.has(`${id}\n${previous.attempt}`)) throw new OperationError('stopping', 'The model is still stopping; try again in a moment');
      if (previous.channel === 'mainline') this.dropPrepared();
      this.beforeStart?.(previous);
      void plan;
      return streamResume(r, { id, request_id: requestId });
    });
    if (created.created) this.launch(created.turn);
    return created;
  }

  /** host._wake_background: background loops look for their next piece of work. */
  wakeBackground(): void {
    this.onIdle?.();
    for (const listener of this.idleListeners) listener();
  }

  private stopWorker(id: string, turn: Doc) {
    this.workers.get(`${id}\n${turn.attempt}`)?.controller.abort();
  }

  pause(id: string): Doc {
    const turn = this.course.write((r) => ops.streamPause(r, id));
    this.stopWorker(id, turn);
    if (turn.channel === 'mainline') this.discardPrepared();
    return turn;
  }

  private launch(turn: Doc): void {
    const id = turn.id as string;
    const attempt = turn.attempt as number;
    const key = `${id}\n${attempt}`;
    const controller = new AbortController();
    let sequence = (turn.sequence as number) ?? 0;
    const worker: Worker = { controller, channel: turn.channel as string, done: Promise.resolve() };
    this.workers.set(key, worker);
    const emit = (event: ModelEvent) => {
      if (event.kind === 'delta' && controller.signal.aborted) return;
      if (!this.workers.has(key)) return;
      sequence += 1;
      const stored: Doc = { ...event, sequence };
      const pending = this.pending.get(key) ?? { events: [] };
      pending.events.push(stored);
      this.pending.set(key, pending);
      if (event.kind === 'delta') {
        if (worker.channel !== ops.PREPARED_STEP) this.course.publish({ type: 'delta', turn: id, attempt, sequence, text: event.text });
        this.timer ??= setTimeout(() => this.tick(), this.persistInterval);
        return;
      }
      const result = this.persist(key);
      if (event.kind === 'complete' && result && !result.ignored) {
        this.workers.delete(key);
        this.completed(id);
      }
    };
    const fail = (message: string) => {
      this.persist(key);
      const current = this.course.records.turn(id);
      if (!current || current.attempt !== attempt || current.status !== 'running') return;
      sequence = current.sequence as number;
      this.pending.set(key, { events: [{ kind: 'failed', error: message, sequence: sequence + 1 }] });
      this.persist(key);
    };
    worker.done = (async () => {
      try {
        const full = this.course.read((r) => r.turnWithSnapshots(id))!;
        const handler = this.channels.get(turn.channel as string);
        const prompt = handler ? handler.prompt(full) : this.course.read((r) => buildPrompt(r, full, this.course.folder));
        const images = [...(await this.images(full)), ...(this.extraImages?.(full) ?? [])];
        const fast = this.fast?.(full) ?? false;
        const runner = this.models.runner({ small: ops.SMALL_MODEL.includes(turn.channel as string) || fast, fast, channel: turn.channel as string });
        await runner.run(prompt, { cwd: this.course.folder, emit, signal: controller.signal, ...(images.length ? { images } : {}) });
        if (!controller.signal.aborted) fail('Model ended without a completed reply');
      } catch (error) {
        try {
          fail((error as Error).message || (error as Error).name);
        } catch (inner) {
          console.error(`Could not mark turn ${id} attempt ${attempt} failed`, inner);
        }
      } finally {
        this.workers.delete(key);
        this.persist(key);
        this.wakeBackground();
      }
    })();
  }

  /** Source images sent with a turn (Preparation.images): figure crops and problem pages, drawn as files, for a section's
   * first lesson taught without preparation material. Preparation turns (lane A) send them too. */
  private async images(turn: Doc): Promise<string[]> {
    if (!this.course.read((r) => sendsImages(r, turn))) return [];
    const paths: string[] = [];
    for (const [, request] of sourceImages(turn)) {
      const result = (await executeOn(this.course, { op: 'source.render', ...request })) as { images: { path: string }[] };
      paths.push(result.images[0].path);
    }
    return paths;
  }

  private tick(): void {
    this.timer = null;
    for (const key of [...this.pending.keys()]) {
      try {
        this.persist(key);
      } catch (error) {
        console.error('Could not store streamed text', error);
      }
    }
  }

  /** Stores buffered events of one attempt (stream.events). */
  private persist(key: string): Doc | null {
    const pending = this.pending.get(key);
    if (!pending || !pending.events.length) return null;
    this.pending.delete(key);
    const [id, attempt] = key.split('\n');
    try {
      const result = this.course.write((r, plan) => ops.streamEvents(r, plan, id, Number(attempt), pending.events));
      if (result.ignored) this.workers.get(key)?.controller.abort();
      return result;
    } catch (error) {
      const again = this.pending.get(key);
      this.pending.set(key, { events: [...pending.events, ...(again?.events ?? [])] });
      throw error;
    }
  }

  /** Host.completed: every feature's hook for a turn stored as completed, in the host's feature order. Navigation's is
   * here (a step's plan and check, the next step written ahead, pending explanations given); the rest are lane A's
   * features (core/teach/learning.ts), run through `afterComplete`. A hook that fails is logged and the others run. */
  private completed(id: string): void {
    const turn = this.course.read((r) => r.turnWithSnapshots(id));
    if (!turn || turn.status !== 'completed') return;
    const handler = this.channels.get(turn.channel as string);
    if (handler) {
      try {
        handler.completed?.(turn);
      } catch (error) {
        console.error(`Could not finish turn ${id}`, error);
      }
    }
    try {
      this.navigationCompleted(turn);
    } catch (error) {
      console.error(`Navigation could not finish turn ${id}`, error);
    }
    this.afterComplete?.(turn);
  }

  /** Navigation.on_complete */
  private navigationCompleted(turn: Doc): void {
    const id = turn.id as string;
    if (turn.channel !== 'mainline' || id.startsWith('recap:')) return;
    const [lesson, number] = this.course.read((r) => stepOf(r, id));
    if (lesson) {
      this.recordStep(lesson.id as string, turn);
      const after = this.course.records.lesson(lesson.id as string)!;
      if (number! < (after.steps as Doc[]).length) {
        this.prepare(lesson.id as string);
        return; // pending explanations are given within the lesson, by its last step at the latest
      }
    }
    const due = new Set(((((turn.prompt_snapshot as Doc | undefined) ?? {}).session as Doc | undefined)?.due_explanations as Doc[] | undefined ?? []).map((i) => i.id));
    for (const item of ops.deferredList(this.course.records)) {
      if (!due.has(item.id) || item.status !== 'pending') continue;
      try {
        this.course.write((r) => resolveDeferred(r, { id: item.id, answer_interaction_id: 'stream:' + id }));
      } catch (error) {
        if (!(error instanceof OperationError)) throw error;
      }
    }
  }

  /** Navigation._record_step: an invalid plan or check is dropped without losing the other. */
  private recordStep(lessonId: string, turn: Doc): void {
    const reply = taggedObject(STEP_REPLY, turn.final_text);
    let fields: Doc = reply ? Object.fromEntries(['title', 'remaining', 'check'].filter((k) => k in reply).map((k) => [k, reply[k]])) : {};
    for (;;) {
      try {
        this.course.write((r) => ops.lessonReply(r, { id: lessonId, turn_id: turn.id, ...fields }));
        return;
      } catch (error) {
        const code = (error as OperationError).code;
        const dropped = code === 'invalid_plan' ? ['title', 'remaining'] : code === 'invalid_check' ? ['check'] : [];
        if (!dropped.some((k) => k in fields)) throw error;
        fields = Object.fromEntries(Object.entries(fields).filter(([k]) => !dropped.includes(k)));
      }
    }
  }

  /** Navigation.recover: plans of steps completed just before a crash. */
  private recoverReplies(): void {
    const turns = new Map(this.course.records.briefTurns().map((t) => [t.id, t]));
    for (const lesson of this.course.records.lessons()) {
      for (const step of lesson.steps as Doc[]) {
        if (step.turn_id && !step.replied && turns.get(step.turn_id as string)?.status === 'completed') this.recordStep(lesson.id as string, this.course.records.turn(step.turn_id as string)!);
      }
    }
  }

  /** Resolves once no model turn runs, including turns that completion hooks start (tests, measurements). */
  async idle(): Promise<void> {
    for (let i = 0; i < 400; i++) {
      const workers = [...this.workers.values()];
      if (!workers.length && !this.course.records.briefTurns().some((t) => t.status === 'running')) return;
      await Promise.all(workers.map((w) => w.done));
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('turns kept running');
  }

  /** Waits for a turn's worker (tests). */
  async wait(id: string): Promise<Doc> {
    for (const [key, worker] of this.workers) if (key.startsWith(id + '\n')) await worker.done;
    return this.course.records.turn(id)!;
  }

  async close(): Promise<void> {
    this.closing = true;
    this.learning.stop();
    const workers = [...this.workers.entries()];
    for (const [key, worker] of workers) {
      const id = key.split('\n')[0];
      try {
        this.course.write((r) => ops.streamPause(r, id));
      } catch {
        // already stopped
      }
      worker.controller.abort();
    }
    await Promise.race([Promise.all(workers.map(([, w]) => w.done)), new Promise((resolve) => setTimeout(resolve, 12000))]);
    if (this.timer) clearTimeout(this.timer);
    this.tick();
  }
}
