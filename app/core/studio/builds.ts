// Builds the next outlined chapter in the background (ADR 0004), after the learner's own requests, ported from
// throughline/server/builds.py. A build is a read-only teacher turn on the `build` channel whose reply is the chapter as
// JSON; it is saved with chapter_build.complete (through curriculum.chapter.save) and retried once with the error.

import { pyDumps, type Doc } from '../db/record';
import { OperationError } from '../course/records';
import { LANGUAGES, LEARNER_CHANNELS } from '../course/operations';
import { Prompt } from '../model/runner';
import type { Teacher } from '../teach/teacher';
import { pyFormat } from '../teach/prompts';
import { executeOn, operation as operationOf } from '../ops/registry';
import * as W from './build-wording';

const SOURCE_LIMIT = 60_000; // characters of source text in one build prompt
const UNIT_OVERHEAD = 60; // what one unit's JSON framing costs, counted against the limit
const INTERVAL = 2000; // between checks when nothing wakes the loop
const START_DELAY = 500;

/** pathlib's Path(path).name on this platform: Windows splits on both separators, others only on '/'. A course built on
 * Windows and opened elsewhere keeps its stored Windows paths, and the prompt names them as the Python app would. */
const basename = (path: string) => (process.platform === 'win32' ? path.split(/[\\/]/) : path.split('/')).pop() ?? path;

/** prompts.chapter_build */
export function chapterBuildPrompt(data: Doc, language: string, truncated: boolean, retry?: Doc | null): string {
  const target = data.target as Doc;
  let prompt = pyFormat(W.CHAPTER_BUILD, { title: target.title as string, chapter_id: target.id as string, language: LANGUAGES[language] });
  if (truncated) prompt += '\n' + W.BUILD_TRUNCATED;
  prompt +=
    '\nCourse data: outline lists every chapter, with built=true when it has sections; built_route lists the built chapters and their sections; ' +
    'source_units lists, per source, the units no built chapter maps yet ("unmapped") and, as context, units set aside or awaiting review ' +
    '("deferred", "needs_review", with the reason):\n' +
    pyDumps(data);
  if (retry)
    prompt +=
      '\nYour previous reply could not be saved. The host rejected it with this error: ' +
      retry.error +
      '\nCorrect it and return the complete JSON object again, not a patch. Previous reply (data):\n' +
      retry.reply;
  return prompt;
}

export class ChapterBuilds {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private started = false;
  private busy = false;

  constructor(private teacher: Teacher) {
    teacher.channel('build', { prompt: (turn) => this.prompt(turn), completed: (turn) => this.completed(turn) });
  }

  private get course() {
    return this.teacher.course;
  }

  start(): void {
    this.started = true;
    void this.recover().finally(() => {
      this.timer = setTimeout(() => this.wake(), START_DELAY);
    });
    this.teacher.onIdle = () => this.wake();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** Checks for a queued build now, and every INTERVAL after. */
  wake(): void {
    if (this.stopped || !this.started) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.wake(), INTERVAL);
    if (this.busy) return;
    this.busy = true;
    this.schedule()
      .catch((error) => {
        if (!(error instanceof OperationError)) console.error('Chapter build scheduling failed; retrying', error);
      })
      .finally(() => (this.busy = false));
  }

  private async state(): Promise<Doc[]> {
    return ((await executeOn(this.course, { op: 'chapter_build.list' })) as Doc).builds as Doc[];
  }

  /** The learner asked for a chapter; it starts once their own requests have finished. */
  async request(chapterId: string): Promise<Doc> {
    const result = (await executeOn(this.course, { op: 'chapter_build.request', chapter_id: chapterId, trigger: 'learner' })) as Doc;
    this.wake();
    return { build: result.build };
  }

  /** Studying the last built chapter asks for the next outlined one, once. */
  private async autoRequest(): Promise<void> {
    const status = (await executeOn(this.course, { op: 'course.status' })) as Doc;
    const conceptId = ((status.position as Doc | null) ?? {}).concept_id as string | undefined;
    const chapters = ((await executeOn(this.course, { op: 'curriculum.view' })) as Doc).chapters as Doc[];
    const built = chapters.map((c, i) => ((c.concept_ids as string[]).length ? i : -1)).filter((i) => i >= 0);
    const last = built.at(-1);
    if (!conceptId || last === undefined || last + 1 >= chapters.length || !(chapters[last].concept_ids as string[]).includes(conceptId)) return;
    try {
      await executeOn(this.course, { op: 'chapter_build.request', chapter_id: chapters[last + 1].id, trigger: 'auto' });
    } catch (error) {
      if (!(error instanceof OperationError)) throw error; // another chapter is being built
    }
  }

  async schedule(): Promise<Doc> {
    await this.autoRequest();
    const queued = (await this.state()).find((b) => b.status === 'queued');
    if (!queued) return { started: false, reason: 'nothing_queued' };
    const turns = this.course.records.briefTurns();
    // A paused build can still be shutting down; never run two builds.
    if (turns.some((t) => t.channel === 'build' && (t.status === 'running' || this.teacher.workerAlive(t.id)))) return { started: false, reason: 'building' };
    if (turns.some((t) => LEARNER_CHANNELS.includes(t.channel) && t.status === 'running')) return { started: false, reason: 'learner_active' };
    const turnId = 'build-' + crypto.randomUUID();
    await executeOn(this.course, { op: 'chapter_build.begin', chapter_id: queued.chapter_id, turn_id: turnId });
    const anchor = await this.anchor(queued.chapter_id as string);
    // A turn that could not start leaves the build interrupted, for the learner to retry.
    const turn = this.teacher.startChannelTurn({ id: turnId, concept_id: anchor, channel: 'build', record_user: false, prompt: W.BUILD_REQUEST });
    return { started: true, turn };
  }

  /** Every turn belongs to a route section: the last one before the chapter being built. */
  private async anchor(chapterId: string): Promise<string> {
    const model = (await executeOn(this.course, { op: 'curriculum.view' })) as Doc;
    const before: string[] = [];
    for (const chapter of model.chapters as Doc[]) {
      if (chapter.id === chapterId) break;
      before.push(...(chapter.concept_ids as string[]));
    }
    return (before.length ? before : (model.route as string[])).at(-1)!;
  }

  /** The build turn's prompt. Built synchronously from reads of the course (the teacher asks for it when the turn runs). */
  private prompt(turn: Doc): Prompt {
    const data = this.course.read((r, plan) => this.data(r, plan, turn));
    if (!data) throw new OperationError('stale_build', 'This chapter build is no longer current');
    return new Prompt(null, chapterBuildPrompt(data.data, (turn.language as string) ?? 'en', data.truncated, data.retry));
  }

  /** builds._data over direct reads (the operations' results, read through the same records). */
  private data(r: import('../course/records').Records, plan: import('../course/operations').Plan, turn: Doc): { data: Doc; truncated: boolean; retry: Doc | null } | null {
    const reads = readOps(r, plan, this.course.folder);
    const record = (reads('chapter_build.list').builds as Doc[]).find((b) => b.turn_id === turn.id);
    if (!record) return null;
    const model = reads('curriculum.view');
    const status = reads('course.status');
    const chapters = model.chapters as Doc[];
    const index = chapters.findIndex((c) => c.id === record.chapter_id);
    const concepts = new Map((model.concepts as Doc[]).map((c) => [c.id as string, c]));
    const brief = (c: Doc) => Object.fromEntries(['id', 'title', 'summary'].filter((k) => c[k]).map((k) => [k, c[k]]));
    const data: Doc = {
      course: ((status.course as Doc | null) ?? {}).title ?? null,
      target: brief(chapters[index]),
      outline: chapters.map((c) => ({ ...brief(c), built: (c.concept_ids as string[]).length > 0 })),
      built_route: chapters
        .filter((c) => (c.concept_ids as string[]).length)
        .map((c) => ({
          chapter_id: c.id,
          title: c.title,
          sections: (c.concept_ids as string[]).map((cid) => Object.fromEntries(['id', 'title', 'prerequisites'].filter((k) => k in concepts.get(cid)!).map((k) => [k, concepts.get(cid)![k]]))),
        })),
    };
    const snapshot = (turn.prompt_snapshot as Doc | undefined) ?? {};
    if (snapshot.learner_profile) data.learner_profile = snapshot.learner_profile;
    const previous = [...chapters.slice(0, index)].reverse().find((c) => (c.concept_ids as string[]).length);
    const [units, truncated] = this.units(reads, status.sources as Doc[], new Set(previous ? (previous.concept_ids as string[]) : []));
    data.source_units = units;
    const waiting = this.waitingParts(reads, model);
    if (waiting.length) data.waiting_parts = waiting;
    return { data, truncated, retry: (record.retry as Doc | undefined) ?? null };
  }

  /** Homework parts a built chapter left for later (ADR 0012): their unit is already mapped, so source_units omits it. */
  private waitingParts(reads: Reads, model: Doc): Doc[] {
    const concepts = model.concepts as Doc[];
    const key = (q: unknown, s: unknown, u: unknown) => JSON.stringify([q ?? null, s ?? null, u ?? null]);
    const mapped = new Set(concepts.flatMap((c) => ((c.exercises as Doc[] | undefined) ?? []).map((e) => key(e.question, e.source_id, e.unit_id))));
    const waiting: Doc[] = [];
    for (const cid of model.route as string[]) {
      const concept = concepts.find((c) => c.id === cid)!;
      for (const exercise of (concept.exercises as Doc[] | undefined) ?? []) {
        for (const part of (exercise.other_parts as Doc[] | undefined) ?? []) {
          if (part.concept_id || mapped.has(key(part.question, exercise.source_id, exercise.unit_id))) continue;
          const ref = { source_id: exercise.source_id, revision: exercise.revision, unit_id: exercise.unit_id };
          let text: string;
          try {
            text = (((reads('source.units', { refs: [ref] }).sources as Doc[])[0].unit as Doc).text as string) ?? '';
          } catch (error) {
            if (error instanceof OperationError) continue;
            throw error;
          }
          waiting.push({
            question: part.question,
            ...(exercise.part_of ? { part_of: exercise.part_of } : {}),
            ...ref,
            text,
            mapped_part: { question: exercise.question ?? '', concept_id: cid },
          });
        }
      }
    }
    return waiting;
  }

  /** Unmapped units first, then set-aside ones as context, within the limit, starting after the previous chapter's material. */
  private units(reads: Reads, sources: Doc[], previousIds: Set<string>): [Doc[], boolean] {
    const every = reads('curriculum.coverage').units as Doc[];
    const texts = new Map<string, string>();
    const k = (s: unknown, u: unknown) => `${s}\n${u}`;
    for (const source of sources) {
      if (!source.revision) continue;
      let snapshot: Doc;
      try {
        snapshot = reads('source.read', { source_id: source.id, revision: source.revision });
      } catch (error) {
        if (error instanceof OperationError) continue;
        throw error;
      }
      for (const unit of snapshot.units as Doc[]) texts.set(k(source.id, unit.id), (unit.text as string) || '');
    }
    const order = new Map(every.map((u, i) => [k(u.source_id, u.unit_id), i]));
    let anchor = -1;
    for (const u of every)
      if (u.disposition === 'mapped' && (u.concept_ids as string[]).some((c) => previousIds.has(c))) anchor = Math.max(anchor, order.get(k(u.source_id, u.unit_id))!);
    // Blank units give the builder nothing to place. Python's str.strip() and JavaScript's trim() agree on these texts'
    // blank pages and lines (whitespace only), which is all this test needs.
    const units = every.filter((u) => u.disposition !== 'mapped' && (texts.get(k(u.source_id, u.unit_id)) ?? '').trim());
    const at = (u: Doc) => order.get(k(u.source_id, u.unit_id))!;
    const rotated = [...units].sort((a, b) => Number(at(a) <= anchor) - Number(at(b) <= anchor) || at(a) - at(b));
    const chosen: Doc[] = [];
    let used = 0;
    let truncated = false;
    for (const wanted of [['unmapped'], ['deferred', 'needs_review']]) {
      for (const unit of rotated) {
        if (!wanted.includes(unit.disposition as string)) continue;
        const cost = Array.from(texts.get(k(unit.source_id, unit.unit_id))!).length + UNIT_OVERHEAD;
        if (used + cost > SOURCE_LIMIT) {
          truncated = true;
          continue;
        }
        used += cost;
        chosen.push(unit);
      }
    }
    chosen.sort((a, b) => at(a) - at(b));
    const names = new Map(sources.map((s) => [s.id as string, basename(s.path as string)]));
    const grouped: Doc[] = [];
    for (const unit of chosen) {
      const last = grouped.at(-1);
      if (!last || last.source_id !== unit.source_id || last.revision !== unit.revision)
        grouped.push({ source_id: unit.source_id, revision: unit.revision, title: names.get(unit.source_id as string) ?? null, units: [] });
      const entry: Doc = { unit_id: unit.unit_id, disposition: unit.disposition, text: texts.get(k(unit.source_id, unit.unit_id)) };
      if (unit.reason) entry.reason = unit.reason;
      (grouped.at(-1)!.units as Doc[]).push(entry);
    }
    return [grouped, truncated];
  }

  /** builds.on_complete: save the chapter, or queue the retry with the error. */
  private completed(turn: Doc): void {
    void (async () => {
      const record = (await this.state()).find((b) => b.turn_id === turn.id);
      if (!record || record.status !== 'building') return;
      const reply = (turn.final_text as string) || '';
      const request = { chapter_id: record.chapter_id, turn_id: turn.id };
      try {
        await executeOn(this.course, { ...request, ...(await this.parse(reply)), op: 'chapter_build.complete' });
      } catch (error) {
        if (!(error instanceof OperationError)) throw error;
        if (error.code === 'stale_build') return;
        await executeOn(this.course, { ...request, op: 'chapter_build.reject', error: error.message, reply });
      } finally {
        this.wake();
      }
    })().catch((error) => console.error('Could not save the chapter build', error));
  }

  /** The reply as a chapter.save request; anything malformed is an OperationError the retry can quote. */
  async parse(text: string): Promise<Doc> {
    let raw = text.trim();
    if (raw.startsWith('```')) {
      const body = raw.includes('\n') ? raw.slice(raw.indexOf('\n') + 1) : raw;
      const end = body.lastIndexOf('```');
      raw = end >= 0 ? body.slice(0, end) : body;
    }
    let reply: Doc;
    try {
      reply = JSON.parse(raw);
    } catch (error) {
      throw new OperationError('invalid_build', `The reply is not valid JSON: ${(error as Error).message}`);
    }
    if (typeof reply !== 'object' || reply === null || Array.isArray(reply) || !Array.isArray(reply.concepts) || !reply.concepts.length)
      throw new OperationError('invalid_build', 'The reply must be a JSON object with a nonempty concepts array');
    const coverage = reply.coverage ?? [];
    const isObject = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
    if (!Array.isArray(coverage) || !coverage.every(isObject) || !(reply.concepts as unknown[]).every(isObject))
      throw new OperationError('invalid_build', 'concepts and coverage must be arrays of objects');
    const existing = new Set((((await executeOn(this.course, { op: 'curriculum.view' })) as Doc).concepts as Doc[]).map((c) => c.id));
    for (const concept of reply.concepts as Doc[]) {
      // chapter.save would move it here from its own chapter.
      if (existing.has(concept.id)) throw new OperationError('invalid_build', `Concept id ${concept.id} already exists in the course; give every new section a new id`);
      for (const field of ['core_question', 'objective'])
        if (typeof concept[field] !== 'string' || !(concept[field] as string).trim()) throw new OperationError('invalid_build', `Concept ${concept.id ?? 'None'} needs a ${field}`);
    }
    // Only a review of the original pages verifies a location, and nobody reviewed these.
    const pending = (coverage as Doc[]).map((e) => ({ ...Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'verification_note')), verification: 'pending' }));
    const result: Doc = { concepts: reply.concepts, coverage: pending };
    if (typeof reply.summary === 'string') result.summary = reply.summary;
    return result;
  }

  /** Finishes a build whose reply was saved just before a crash, without a model call. */
  async recover(): Promise<void> {
    for (const record of await this.state()) {
      if (record.status !== 'building') continue;
      const turn = this.course.records.turn(record.turn_id as string);
      if (turn?.status === 'completed') this.completed(turn);
    }
  }
}

type Reads = (op: string, fields?: Doc) => Doc;

/** Runs read operations synchronously on records already in a read transaction (for a prompt, built synchronously). */
function readOps(r: import('../course/records').Records, plan: import('../course/operations').Plan, folder: string): Reads {
  return (op, fields = {}) => {
    const found = operationOf(op);
    if (!found) throw new OperationError('unknown_operation', op);
    return found.run({ records: r, plan, folder }, { op, ...fields }) as Doc;
  };
}
