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

const STEP_REPLY = /<lesson-step>\s*(\{[\s\S]*?\})\s*<\/lesson-step>/;
const MEMORY_NOTE = /<course-memory>\s*(\{[\s\S]*?\})\s*<\/course-memory>/;
const COURSE_CHANGE = /<course-change>\s*(\{[\s\S]*?\})\s*<\/course-change>/;

/** The JSON object a reply carries in a tagged block, or null when it is missing or invalid. */
export function taggedJson(pattern: RegExp, text: unknown): Doc | null {
  const match = pattern.exec(typeof text === 'string' ? text : '');
  if (!match) return null;
  try {
    const value = JSON.parse(match[1]);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

type Worker = { controller: AbortController; done: Promise<void>; channel: string };
type Pending = { events: Doc[] };

/** A channel served outside the lesson flow (a chapter build, and lane A's background work): its own prompt and its
 * own hook when a turn completes. Registered with `teacher.channel(name, handler)`. */
export type ChannelHandler = {
  prompt(turn: Doc): Prompt;
  completed?(turn: Doc): void;
};

export class Teacher {
  persistInterval = 250;
  private channels = new Map<string, ChannelHandler>();
  /** Called after any turn ends (completed, failed or paused): background loops start their next piece of work. */
  onIdle: (() => void) | null = null;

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
  }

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
    const created = this.course.write((r, plan) => {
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
      const taught = r.briefTurns().some((t) => t.channel === 'mainline' && t.concept_id === conceptId && !t.chapter_id);
      if (taught && body.kind !== 'new') return this.startTurn({ id, concept_id: conceptId, channel: 'mainline', prompt: prompt || W.DEFAULT_LESSON_REQUEST });
      this.ensureSingleMainline(id, 'Pause the current lesson before starting another');
      const ctx = ops.context(r, plan, conceptId);
      const outline = this.overviewSteps(r, plan, ctx)
        .filter((s): s is string => typeof s === 'string' && !!s.trim())
        .map((s) => s.trim().slice(0, 200))
        .slice(0, ops.MAX_STEPS);
      const request = prompt || W.STEP_LESSON_REQUEST;
      ops.lessonBegin(r, plan, { id, concept_id: conceptId, request, steps: [((ctx.concept as Doc).title as string).slice(0, 200)], outline });
      ops.lessonStep(r, plan, { id, turn_id: id });
      return this.startTurn({ id, concept_id: conceptId, channel: 'mainline', prompt: request });
    });
    if (created.launch) this.launch(created.launch);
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

  /** Navigation.continue_lesson: teach the next planned step, revealing the prepared one when its prompt still applies. */
  continueLesson(lessonId: string, body: { id?: string }): Doc {
    const id = body.id || crypto.randomUUID();
    const created = this.course.write((r, plan) => {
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
      const prepared = this.prepared(r, lesson);
      if (!prepared) {
        this.dropPrepared();
        ops.lessonStep(r, plan, { id: lessonId, turn_id: id });
        return this.startTurn({ id, concept_id: lesson.concept_id as string, channel: 'mainline', prompt: W.STEP_CONTINUE_REQUEST });
      }
      ops.lessonStep(r, plan, { id: lessonId, turn_id: prepared.id, request_id: id });
      const turn = r.turn(prepared.id as string)!;
      // A revealed prepared step still being written now streams to the page; one already complete is taught.
      const worker = this.workers.get(`${turn.id}\n${turn.attempt}`);
      if (worker) worker.channel = 'mainline';
      return { result: { turn, created: true, prepared: true }, launch: null, completed: turn.status === 'completed' ? (turn.id as string) : null };
    });
    if (created.launch) this.launch(created.launch);
    if ('completed' in created && created.completed) this.completed(created.completed);
    return created.result;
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
  enterSection(conceptId: string, requestId: string): Doc {
    const result = this.course.write((r, plan) => {
      const position = r.setting<Doc>('position') ?? {};
      const active = r.setting<string>('teaching/active_branch');
      if ((active && r.record('sidequestions', active)) || r.list<Doc>('web_branches').some((b) => b.choice === 'accept' && !b.returned))
        throw new OperationError('active_branch', 'Return to the teaching mainline first');
      if (!plan.route.includes(conceptId)) throw new OperationError('unknown_concept', 'That section is not on the route');
      if (conceptId === position.concept_id) return { position, replayed: true };
      this.dropPrepared();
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
      const unfinished = this.course.records.lessons(conceptId).find((l) => !l.replaced_by && (l.steps as Doc[]).some((s) => !s.turn_id));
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

  /** The lesson's prepared step when its prompt still applies (Navigation._prepared). */
  private prepared(r: Course['records'], lesson: Doc): Doc | null {
    if (!lesson.prepared) return null;
    const turn = r.turnWithSnapshots(lesson.prepared as string);
    if (!turn) return null;
    const ahead = ((turn.prompt_snapshot as Doc).lesson_step as Doc | undefined) ?? {};
    const taught = (lesson.steps as Doc[]).filter((s) => s.turn_id);
    if (
      turn.channel === ops.PREPARED_STEP &&
      ['running', 'completed'].includes(turn.status as string) &&
      taught.length &&
      ahead.number === taught.length + 1 &&
      pyDumps(ahead.missed_check ?? null) === pyDumps(missedCheck(taught[taught.length - 1])) &&
      (turn.language ?? 'en') === ops.language(r)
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
        steps.find((s) => !s.turn_id)?.written ||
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

  /** Drops every prepared step, stopping any still being written. */
  discardPrepared(): void {
    this.course.write(() => this.dropPrepared());
  }

  /** discardPrepared inside the caller's write: the prepared steps are dropped and paused there, and their workers are
   * told to stop (they stop after the write commits). */
  private dropPrepared(): void {
    const r = this.course.records;
    for (const lesson of r.lessons()) if (lesson.prepared) ops.lessonPrepare(r, lesson.id as string, null);
    for (const t of r.briefTurns()) if (t.channel === ops.PREPARED_STEP && t.status === 'running') this.stopWorker(t.id, ops.streamPause(r, t.id));
  }

  // ---- the turn lifecycle (Host) ----

  /** stream.start inside the caller's write; returns the turn to launch once the write commits. */
  private startTurn(request: Doc): { result: Doc; launch: Doc | null } {
    if (this.closing) throw new OperationError('host_closing', 'Learning server is closing');
    const r = this.course.records;
    const plan = this.course.plan();
    if ((request.channel ?? 'mainline') === 'mainline') this.ensureSingleMainline(request.id as string, 'Pause the current lesson before starting another');
    // before_start: a mainline request drops prepared steps first.
    if ((request.channel ?? 'mainline') === 'mainline') this.dropPrepared();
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
        const prompt = handler ? handler.prompt(full) : this.course.read((r) => buildPrompt(r, full));
        const images = await this.images(full);
        const runner = this.models.runner({ small: ops.SMALL_MODEL.includes(turn.channel as string), channel: turn.channel as string });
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
        this.onIdle?.();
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

  /** Every completion hook a lesson turn has (Host.completed with the ported features). */
  private completed(id: string): void {
    const handled = this.course.records.turn(id);
    const handler = handled && this.channels.get(handled.channel as string);
    if (handler) {
      handler.completed?.(handled);
      return;
    }
    const turn = handled;
    if (!turn || turn.status !== 'completed' || turn.channel !== 'mainline' || (id as string).startsWith('recap:')) return;
    // The hooks run in the Python host's feature order. Navigation first: record the step's plan and check, then start
    // writing the next step ahead, whose snapshot is frozen now, before the memory note below is recorded.
    const [lesson, number] = this.course.read((r) => stepOf(r, id));
    if (lesson) {
      this.recordStep(lesson.id as string, turn);
      const after = this.course.records.lesson(lesson.id as string)!;
      if (number! < (after.steps as Doc[]).length) this.prepare(lesson.id as string);
    }
    // CourseChanges.on_complete, then Memory.on_complete (key points are lane A's: recorded from the last step's block).
    this.course.write((r, plan) => {
      const change = taggedJson(COURSE_CHANGE, turn.final_text);
      if (change && typeof change.request === 'string' && change.request.trim() && change.request.trim().length <= 300 && !r.all('course_change').has(id)) {
        const t = ops.now();
        for (const [cid, c] of r.all('course_change')) if ((c as Doc).status === 'suggested') r.put('course_change', cid, { ...(c as Doc), status: 'superseded', updated_at: t });
        r.put('course_change', id, { id, concept_id: turn.concept_id, request: change.request.trim(), status: 'suggested', created_at: t, updated_at: t });
      }
      const note = taggedJson(MEMORY_NOTE, turn.final_text);
      if (note) {
        try {
          ops.memoryNote(r, plan, id, turn.concept_id as string, ['stream-user:' + id, 'stream:' + id], note);
        } catch (error) {
          if (!(error instanceof OperationError)) throw error;
        }
      }
    });
  }

  /** Navigation._record_step: an invalid plan or check is dropped without losing the other. */
  private recordStep(lessonId: string, turn: Doc): void {
    const reply = taggedJson(STEP_REPLY, turn.final_text);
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
