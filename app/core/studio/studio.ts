// Studio: course work in the app, as a chat with an agent over one long-lived session (ADR 0016), ported from
// throughline/server/studio.py. The agent is the model seam's Studio part (agent.ts): Codex's App Server locally.
//
// The host keeps no transcript. The agent saves its threads; the host records which threads belong to which course
// (`studio.json` beside the teacher settings, keys it does not know kept), forwards the notifications of the threads it
// has open to the page, and holds the approvals and questions the agent waits on until the learner answers them.

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { lock } from '../platform/lock';
import { AgentError, type AgentMessage, type AgentSession, type StudioAgent } from './agent';

export const CLIENT = 'throughline_studio'; // also the threads' originator, which keeps them apart from teaching threads
// Notifications about a thread that the page draws; moderation, predictions and read state it ignores.
const FORWARDED = /^((thread|turn|item)\/|error$)/;
const IGNORED = new Set(['turn/moderationMetadata', 'thread/prediction/updated', 'thread/readState/changed']);
const HISTORY = 200; // turns of a thread the page shows, most recent last
/** Largest attachment (tests lower it). */
export const LIMITS = { upload: 200 * 1024 * 1024 };
const PARAGRAPH = '\n\n';
const INSTRUCTIONS = [
  "You are working in Throughline Studio, the Throughline app's own Codex chat for course work. " +
    'The learner is in the app{course}. Use the $throughline skill for course work: creating a course, adding files, ' +
    'building or rebuilding chapters, reviewing pages, changing how a course is taught.',
  'The app is already open, so never run `throughline open` or `throughline stop`. When a piece of course ' +
    'work is done, say what changed and name the course; the open app shows the changes by itself. Files the learner ' +
    "attaches here are already copied into the course's `inputs/` folder: register them where they are.",
  'Studio is a small panel beside the course, so keep replies brief and lead with what the learner has to decide.',
].join(PARAGRAPH);
// Before a course is open, on the library page, Studio works for the library as a whole. Its threads are filed under
// this key until the learner opens the course one made.
export const LIBRARY = 'library';
const LIBRARY_INSTRUCTIONS = [
  "You are working in Throughline Studio, the Throughline app's own Codex chat for course work. " +
    'The learner is on the course library page, with no course open. Use the $throughline skill: most often they ' +
    'want to make a new course from their files; they may also ask for work on an existing course by name.',
  'The app is already open, so never run `throughline open` or `throughline stop`. Files the learner ' +
    "attaches here are kept in the library's `.intake/` folder until a course takes them: copy the ones a new course " +
    "uses into its `inputs/` folder and register them there. When a course is made or changed, say so and name its " +
    'folder; the library shows it by itself, and the learner opens it from there.',
  'Keep replies brief and lead with what the learner has to decide.',
].join(PARAGRAPH);
// A new chat's title, written as Codex's own app writes one: from the first message, by a short side turn.
const TITLE_LENGTH = 36;
const TITLE_PROMPT = [
  'You are a helpful assistant. You will be presented with a user prompt, and your job is to provide a short title ' +
    'for the task it starts. The task is course work in Throughline, an app for learning from your own materials.',
  `Generate a concise UI title (up to ${TITLE_LENGTH} characters) that names the task: an imperative verb first, ` +
    'under 5 words where possible, and the course or subject when the prompt names one. If the prompt is already a ' +
    'short clear title, reuse it verbatim. Leave out skill names such as $throughline. Write the title in the language ' +
    'of the user prompt.',
  '',
  'User prompt:',
  '{prompt}',
].join('\n');
const TITLE_SCHEMA = { type: 'object', properties: { title: { type: 'string', minLength: 1, maxLength: 60 } }, required: ['title'], additionalProperties: false };
const TITLE_TIMEOUT = 30;
/** How long Stop waits for the agent to answer, and then to end the turn, before restarting it (tests shorten it). */
/** Seconds: how long Stop waits, and how long Studio keeps an idle Codex before closing it (tests lower them). */
export const TIMEOUTS = { stop: 10, idle: 600 };

// What the agent may ask the learner while a Studio turn runs, answered from the transcript.
const ASKS = new Set(['item/commandExecution/requestApproval', 'item/fileChange/requestApproval', 'item/permissions/requestApproval', 'item/tool/requestUserInput']);
const DECISIONS = new Set(['accept', 'acceptForSession', 'decline', 'cancel']);
// A bogus thread: a Codex with these methods rejects it as unknown, one without them as an unknown method.
const PROBE = '00000000-0000-0000-0000-000000000000';
const NEEDED = ['thread/turns/list', 'turn/steer'];
export const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export const CONTEXT = 'Context from Throughline: '; // how a hand-off's context reaches the agent

export class StudioError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Whether text names a course's folder, and not one whose name only contains it (`physics` in `physics-final`). */
const names = (text: string, course: string) => text.split(/[^a-z0-9-]+/).includes(course);

// Codex lets one process at a time write to a chat, and keeps it from the others for as long as it has the chat loaded.
const HELD = /already has an active writer/;

const fail = (error: unknown): never => {
  if (error instanceof AgentError && HELD.test(error.message))
    throw new StudioError('studio_chat_held', 'This chat is open in another Codex, such as the Codex app. Quit it there to carry on here, or start a new chat.');
  if (error instanceof AgentError) throw new StudioError(error.code === 'studio_unanswered' ? 'studio_failed' : error.code, error.message);
  throw error;
};

type Thread = Record<string, any>;
const summary = (thread: Thread, running: boolean) => ({
  id: thread.id,
  name: thread.name || '',
  preview: thread.preview || '',
  updated_at: thread.updatedAt ?? null,
  running,
});

/** The agent's input for one message, as Codex's own composer sends it (studio.message_input): the text with the spans
 * its chips cover (`elements`, as code-point offsets, which Codex counts in UTF-8 bytes), then where a hand-off came
 * from, the skills and files it names and the images attached to it (local paths). */
export function messageInput(
  text: string,
  elements: { start: number; end: number }[] = [],
  skills: { name: string; path: string }[] = [],
  mentions: { name: string; path: string }[] = [],
  images: string[] = [],
  context: string | null = null,
): Record<string, unknown>[] {
  const points = Array.from(text);
  const byte = (offset: number) => Buffer.byteLength(points.slice(0, offset).join(''));
  const spans = elements
    .filter((e) => 0 <= e.start && e.start < e.end && e.end <= points.length)
    .map((e) => ({ byteRange: { start: byte(e.start), end: byte(e.end) }, placeholder: points.slice(e.start, e.end).join('') }));
  const items: Record<string, unknown>[] = text.trim() ? [{ type: 'text', text, text_elements: spans }] : [];
  if (context && context.trim()) items.push({ type: 'text', text: CONTEXT + context.trim(), text_elements: [] });
  for (const s of skills) items.push({ type: 'skill', name: s.name, path: s.path });
  for (const m of mentions) items.push({ type: 'mention', name: m.name, path: m.path });
  for (const p of images) items.push({ type: 'localImage', path: p });
  return items;
}

/** What Studio needs to know from the deployment: the teacher's settings, the small model, the library's courses. */
export interface StudioHost {
  /** The teacher's model, effort and service tier, and the small model (settings.json). */
  teacher(): { model: string; effort: string; service_tier: string; small_model: string | null };
  /** The library folder, or null for a host serving single courses. */
  library: string | null;
  /** The names of the library's courses whose route has sections (a library chat "made" them). */
  routed(name: string): boolean;
  /** Where studio.json lives. */
  configPath: string;
  /** Windows needs Codex's sandbox set up before Library access works. */
  windows: boolean;
}

type Config = { full_access: boolean; courses: Record<string, string[]>; began: Record<string, string[]>; model: string; effort: string };

const held = new Map<string, { depth: number; release: () => void }>();

/** The cross-process lock beside a per-user file (userfiles.locked): flock on `<file>.lock`, as the Python app takes it,
 * re-entrant within this process. */
function withLock<T>(path: string, run: () => T): T {
  const lockPath = `${path}.lock`;
  let entry = held.get(lockPath);
  if (!entry) {
    mkdirSync(dirname(path), { recursive: true });
    const taken = lock(lockPath);
    entry = { depth: 0, release: () => taken.release() };
    held.set(lockPath, entry);
  }
  entry.depth++;
  try {
    return run();
  } finally {
    entry.depth--;
    if (entry.depth === 0) {
      held.delete(lockPath);
      entry.release();
    }
  }
}

/** Writes a per-user JSON file atomically, keeping keys this version does not know (userfiles.write_json). */
function writeJson(path: string, data: Record<string, unknown>): void {
  withLock(path, () => {
    let kept: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) kept = parsed;
    } catch {
      // none yet
    }
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify({ ...kept, ...data }, null, 2));
    renameSync(temporary, path);
  });
}

export type StudioEvent = { method: string; params: Record<string, unknown> };

/** What Studio's routes ask of a person's Studio (routes.ts). The core's Studio, over a StudioAgent, is one; a host with
 * many accounts may supply its own (its agents in sandboxes, its chats in its own records, a reader shown the owner's
 * chats), with the same answers in the same shapes, and the page and routes stay as they are. `course` is a course
 * folder, or LIBRARY. */
export interface StudioService {
  readonly library: string | null;
  subscribe(listener: (event: StudioEvent) => void): () => void;
  ready(): Promise<void>;
  access(): ReturnType<Studio['access']>;
  checkedAccess(): Promise<ReturnType<Studio['access']>>;
  setFullAccess(on: boolean): ReturnType<Studio['access']>;
  setUpSandbox(): Promise<unknown>;
  choice(): { model: string; effort: string };
  setChoice(model?: unknown, effort?: unknown): { model: string; effort: string };
  activity(course: string): { running: string[]; waiting: unknown[]; chats: number };
  threads(course: string): Promise<ReturnType<typeof summary>[]>;
  history(course: string, thread: string): Promise<Record<string, unknown>>;
  send(course: string, threadId: string | null, items: Record<string, unknown>[]): Promise<{ thread: string; turn: string; steered: boolean }>;
  interrupt(course: string, thread: string): Promise<{ thread: string; restarted?: boolean }>;
  rename(course: string, thread: string, name: string): Promise<{ thread: string }>;
  archive(course: string, thread: string): Promise<{ thread: string }>;
  answer(request: string, body: { decision?: unknown; answers?: unknown }): { id: string };
  skills(course: string): Promise<{ name: string; path: string; title: string; description: string }[]>;
  search(course: string, query: string): Promise<{ name: string; path: string; absolute: string }[]>;
  intake(): string;
  refile(thread: string, course: string): { thread: string; course: string };
}

export class Studio implements StudioService {
  private session: AgentSession | null = null;
  private starting: Promise<AgentSession> | null = null;
  /** Threads the running session has loaded for Studio. */
  private owned = new Set<string>();
  /** thread -> its running turn */
  readonly active = new Map<string, string>();
  /** thread -> its last finished turn, which a slow turn/start reply must not mark running again */
  private ended = new Map<string, string>();
  /** request id -> [the agent's id, what it asked], until the learner answers */
  private pending = new Map<string, [string | number, { id: string; method: string; params: Record<string, any> }]>();
  /** side thread writing a chat's title -> where its events go */
  private titling = new Map<string, (method: string, params: Record<string, any>) => void>();
  /** chats the learner named, which a title written later must not overwrite */
  private named = new Set<string>();
  /** waiters for a turn to end or the session to stop (Stop) */
  private turnWaiters = new Set<() => void>();
  /** chats Codex does not list even after reading every saved session, such as ones archived in the Codex app */
  private unlisted = new Set<string>();
  /** why this agent cannot run Studio, once known */
  private missing: string | null = null;
  /** true when Windows has no ready sandbox, so Library access cannot run (ADR 0016) */
  private unsandboxed: boolean | null = null;
  /** the Windows sandbox setup under way ('elevated', then 'unelevated'), or why it failed */
  private setup: string | null = null;
  private listeners = new Set<(event: StudioEvent) => void>();
  /** Closes an idle session (`TIMEOUTS.idle`), so a Codex that updated meanwhile is not kept running from its old copy. */
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private agent: StudioAgent,
    private host: StudioHost,
  ) {}

  /** The library folder this Studio works in, or null for a host serving single courses. */
  get library(): string | null {
    return this.host.library;
  }

  subscribe(listener: (event: StudioEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private publish(method: string, params: Record<string, unknown>) {
    for (const listener of this.listeners) listener({ method, params });
  }

  // ---- the per-user record: Full access, Studio's model and effort, the threads of each course, newest first, and for
  // each chat begun on the library page the courses the library had then ----

  config(): Config {
    let data: Record<string, any> = {};
    try {
      data = JSON.parse(readFileSync(this.host.configPath, 'utf8'));
    } catch {
      // none yet
    }
    const isObject = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
    return {
      full_access: data.full_access === true,
      courses: isObject(data.courses) ? data.courses : {},
      began: isObject(data.began) ? data.began : {},
      model: typeof data.model === 'string' ? data.model.trim() : '',
      effort: EFFORTS.includes(data.effort) ? data.effort : '',
    };
  }

  private editing<T>(run: () => T): T {
    return withLock(this.host.configPath, run);
  }

  private save(data: Config) {
    writeJson(this.host.configPath, data);
  }

  private record(course: string, thread: string, keep = true) {
    this.editing(() => {
      const data = this.config();
      const ids = (data.courses[course] ?? []).filter((t) => t !== thread);
      data.courses[course] = keep ? [thread, ...ids] : ids;
      this.save(data);
    });
  }

  /** Files a course's chats under its new folder, when it goes to the trash or comes back from it. */
  move(old: string, fresh: string) {
    this.editing(() => {
      const data = this.config();
      const ids = data.courses[old];
      if (ids === undefined) return;
      delete data.courses[old];
      data.courses[fresh] = [...ids, ...(data.courses[fresh] ?? []).filter((t) => !ids.includes(t))];
      this.save(data);
    });
  }

  private ids(course: string): string[] {
    return this.config().courses[course] ?? [];
  }

  // ---- the session ----

  private async server(): Promise<AgentSession> {
    this.keepAwake();
    if (this.session?.alive() && this.session.current?.() === false && !this.busy()) {
      // Codex updated itself since this session started (#270): start again from the new copy. Its chats carry on.
      const stale = this.session;
      console.warn("Studio's Codex was updated since it started; starting it again");
      this.exited(stale);
      await stale.close();
    }
    if (this.session?.alive()) return this.session;
    if (this.missing) throw new StudioError('studio_unavailable', this.missing);
    this.starting ??= this.open().finally(() => (this.starting = null));
    return this.starting;
  }

  private async open(): Promise<AgentSession> {
    let session: AgentSession;
    const cwd = this.host.library ?? process.env.HOME ?? '.';
    try {
      session = await this.agent.start({ cwd }, (m) => this.message(m), () => this.exited(session));
    } catch (error) {
      if (error instanceof AgentError) throw new StudioError('studio_unavailable', error.message);
      throw error;
    }
    try {
      await session.call('initialize', { clientInfo: { name: CLIENT, title: 'Throughline Studio', version: '1' }, capabilities: { experimentalApi: true } });
      session.notify('initialized', {});
      for (const method of NEEDED) {
        try {
          await session.call(method, { threadId: PROBE, input: [], expectedTurnId: PROBE }, 10);
        } catch (error) {
          if (error instanceof AgentError && error.code === 'studio_unsupported') {
            this.missing = 'Studio needs a newer Codex; update Codex to use it';
            throw new StudioError('studio_unavailable', this.missing);
          }
          if (error instanceof AgentError && error.code === 'studio_unanswered') throw new StudioError('studio_unavailable', error.message);
        }
      }
      if (this.unsandboxed === null) this.unsandboxed = this.host.windows && (await this.readiness(session)) !== 'ready';
    } catch (error) {
      await session.close();
      if (error instanceof AgentError) throw new StudioError('studio_unavailable', error.message);
      throw error;
    }
    this.session = session;
    return session;
  }

  private async readiness(session: AgentSession): Promise<string | null> {
    try {
      return ((await session.call('windowsSandbox/readiness', {}, 10)).status as string) ?? null;
    } catch {
      return null;
    }
  }

  /** Asks Codex to set up its Windows sandbox, with administrator rights first and without them if that fails. */
  async setUpSandbox() {
    const session = await this.server();
    if (!this.unsandboxed) return this.access();
    this.setup = 'elevated';
    void this.startSetup(session, 'elevated');
    return this.access();
  }

  private async startSetup(session: AgentSession, mode: string) {
    try {
      await session.call('windowsSandbox/setupStart', { mode, cwd: this.host.library ?? process.env.HOME ?? '.' }, 30);
    } catch (error) {
      await this.setupDone(mode, false, (error as Error).message);
    }
  }

  private async setupDone(mode: string, success: boolean, error?: string | null) {
    if (success || (this.session && (await this.readiness(this.session)) === 'ready')) {
      this.unsandboxed = false;
      this.setup = null;
    } else if (mode === 'elevated' && this.session) {
      this.setup = 'unelevated';
      void this.startSetup(this.session, 'unelevated');
      return;
    } else {
      this.setup = 'failed: ' + (error || 'Codex could not set up its sandbox');
    }
    this.publish('studio/access', this.access());
  }

  /** Whether the session has work under way: a turn running, or a question waiting on the learner. */
  private busy() {
    return this.active.size > 0 || this.pending.size > 0 || this.titling.size > 0;
  }

  /** Restarts the idle clock: a session nobody uses for `TIMEOUTS.idle` closes, and starts again on the next request. */
  private keepAwake() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => void this.sleep(), TIMEOUTS.idle * 1000);
    (this.idleTimer as { unref?: () => void }).unref?.();
  }

  private async sleep() {
    this.idleTimer = null;
    const session = this.session;
    if (!session) return;
    if (this.busy() || this.starting) return this.keepAwake();
    this.exited(session, false, true);
    await session.close();
  }

  /** Forgets a session that stopped: its turns, and the questions it was waiting on, end with it. `idle` when Studio
   * closed it for want of use: nothing was lost, so the page says nothing. */
  private exited(session: AgentSession, restarted = false, idle = false) {
    if (this.session !== session) return;
    this.session = null;
    this.owned.clear();
    this.active.clear();
    this.ended.clear();
    this.pending.clear();
    for (const wake of this.turnWaiters) wake();
    this.publish('studio/closed', { restarted, idle });
  }

  private message(message: AgentMessage) {
    const { method } = message;
    const params = message.params ?? {};
    if (message.id !== undefined) {
      if (ASKS.has(method) && this.owned.has(params.threadId)) {
        const entry = { id: String(message.id), method, params };
        this.pending.set(entry.id, [message.id, entry]);
        this.publish('studio/request', entry);
      } else this.session?.refuse(message.id, 'Throughline Studio does not handle this request');
      return;
    }
    if (method === 'windowsSandbox/setupCompleted') {
      void this.setupDone(params.mode, params.success, params.error);
      return;
    }
    if (method === 'serverRequest/resolved') {
      const resolved = this.pending.get(String(params.requestId));
      if (resolved) {
        this.pending.delete(String(params.requestId));
        this.publish('studio/resolved', { id: resolved[1].id });
      }
      return;
    }
    const thread = params.threadId ?? params.thread?.id;
    const titling = this.titling.get(thread);
    if (titling) return titling(method, params);
    // Codex's own work counts as use: a long turn keeps its session.
    this.keepAwake();
    if (method === 'item/completed') this.credit(thread, params.item);
    if (method === 'turn/started') this.active.set(thread, params.turn.id);
    else if (method === 'turn/completed') {
      this.active.delete(thread);
      this.ended.set(thread, params.turn.id);
      for (const wake of this.turnWaiters) wake();
    }
    if (method === 'account/rateLimits/updated' || (FORWARDED.test(method) && !IGNORED.has(method) && this.owned.has(thread))) this.publish(method, params);
  }

  async close() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const session = this.session;
    this.session = null;
    if (session) await session.close();
  }

  /** Starts the session, checking that the agent has what Studio needs. */
  async ready() {
    await this.server();
  }

  // ---- access (ADR 0016): the library writable without asking, or Full access ----

  access() {
    const saved = this.config().full_access;
    const failed = (this.setup ?? '').startsWith('failed: ');
    return { full_access: saved, saved, sandbox_missing: !!this.unsandboxed, setting_up: !!this.setup && !failed, setup_error: failed ? this.setup!.slice(8) : null };
  }

  /** Access as Settings shows it. On Windows, whether Codex's sandbox is ready is only known from Codex. */
  async checkedAccess() {
    if (this.host.windows && this.unsandboxed === null) {
      try {
        await this.server();
      } catch {
        // shown as unknown
      }
    }
    return this.access();
  }

  setFullAccess(on: boolean) {
    this.editing(() => {
      const data = this.config();
      data.full_access = !!on;
      this.save(data);
    });
    return this.access();
  }

  // ---- model (ADR 0016): Studio's own model and effort; empty means the teacher's ----

  choice() {
    const data = this.config();
    return { model: data.model, effort: data.effort };
  }

  setChoice(model: unknown = '', effort: unknown = '') {
    const m = String(model ?? '').trim();
    const e = String(effort ?? '').trim();
    if (e && !EFFORTS.includes(e)) throw new StudioError('invalid_settings', `Reasoning effort must be one of ${EFFORTS.join(', ')}`);
    this.editing(() => {
      const data = this.config();
      data.model = m;
      data.effort = e;
      this.save(data);
    });
    return this.choice();
  }

  /** The model, effort and speed of the next turn. The teacher's Fast tier applies only to the teacher's model. */
  private running() {
    const teacher = this.host.teacher();
    const own = this.config();
    const model = own.model || teacher.model;
    return { model, effort: own.effort || teacher.effort, service_tier: model === teacher.model ? teacher.service_tier : '' };
  }

  private cwd(course: string) {
    return this.host.library ?? course;
  }

  private policy(course: string) {
    if (this.access().full_access) return { approvalPolicy: 'never', sandboxPolicy: { type: 'dangerFullAccess' } };
    return {
      approvalPolicy: 'on-request',
      sandboxPolicy: { type: 'workspaceWrite', writableRoots: [this.cwd(course)], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
    };
  }

  private threadSettings(course: string) {
    const current = this.running();
    const full = this.access().full_access;
    const params: Record<string, unknown> = {
      cwd: this.cwd(course),
      approvalPolicy: full ? 'never' : 'on-request',
      sandbox: full ? 'danger-full-access' : 'workspace-write',
      // Codex offers its question tool only in Plan mode unless this feature is on; with it, the skill asks intake and
      // other choices as options the learner clicks. A Codex without it ignores the key.
      config: { model_reasoning_effort: current.effort, 'features.default_mode_request_user_input': true },
      developerInstructions: course === LIBRARY ? LIBRARY_INSTRUCTIONS : INSTRUCTIONS.replace('{course}', `, with the course in ${course} open`),
    };
    if (current.model) params.model = current.model;
    if (current.service_tier) params.serviceTier = current.service_tier;
    return params;
  }

  // ---- threads ----

  /** The names of the library's courses, from their folders, without opening them. */
  private courses(): string[] {
    const root = this.host.library;
    if (!root || !existsSync(root)) return [];
    return readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'course.sqlite3')))
      .map((d) => d.name)
      .sort();
  }

  private built(name: string): boolean {
    try {
      return this.host.routed(name);
    } catch {
      return false; // a course that cannot be read yet
    }
  }

  private began(thread: string): string[] | null {
    const before = this.config().began[thread];
    return Array.isArray(before) ? before : null;
  }

  /** Says that courses are not the work of these library chats: another chat made them, or they were imported or
   * restored while the chats went on. */
  private disown(names: string[], chats: string[]) {
    this.editing(() => {
      const data = this.config();
      let changed = false;
      for (const chat of chats) {
        const before = data.began[chat];
        const more = Array.isArray(before) ? names.filter((name) => !before.includes(name)) : [];
        if (!more.length) continue;
        data.began[chat] = [...before, ...more];
        changed = true;
      }
      if (changed) this.save(data);
    });
  }

  /** A course that came into the library by itself, imported or restored: no chat under way made it. */
  arrived(name: string) {
    this.disown([name], this.ids(LIBRARY));
  }

  /** Tells apart the courses of library chats that go on side by side: a new course is the work of the chat whose
   * command names it, or of the only one Codex is working in. */
  private credit(thread: string, item: Record<string, any>) {
    if (item?.type !== 'commandExecution' && item?.type !== 'fileChange') return;
    const { courses, began } = this.config();
    const chats = courses[LIBRARY] ?? [];
    const others = chats.filter((t) => t !== thread && Array.isArray(began[t]));
    if (!others.length || !chats.includes(thread) || !Array.isArray(began[thread])) return;
    const alone = !others.some((t) => this.active.has(t));
    const touched = JSON.stringify([item.command, item.changes?.map((c: { path?: string }) => c.path)]);
    const mine = this.courses().filter((name) => !began[thread].includes(name) && (alone || names(touched, name)));
    if (mine.length) this.disown(mine, others);
  }

  /** The chats begun on the library page that may be making or have made a course, built or not; more than one when
   * the host cannot tell. A chat already filed under the course it made is still named. */
  makers(name: string): string[] {
    if (!this.host.library) return [];
    const { courses, began } = this.config();
    const chats = [...(courses[LIBRARY] ?? []), ...(courses[resolve(this.host.library, name)] ?? [])];
    return chats.filter((t) => Array.isArray(began[t]) && !began[t].includes(name));
  }

  /** What Codex is doing in a chat: waiting for the learner, working, or nothing. */
  state(thread: string): 'waiting' | 'working' | null {
    if ([...this.pending.values()].some(([, e]) => e.params.threadId === thread)) return 'waiting';
    return this.active.has(thread) ? 'working' : null;
  }

  /** The library page's chats under way, for its cards. */
  making(): { thread: string; state: 'waiting' | 'working' }[] {
    return this.ids(LIBRARY).flatMap((thread) => {
      const state = this.state(thread);
      return state ? [{ thread, state }] : [];
    });
  }

  /** The courses a library chat made: in the library now, with a route, and not there when the chat began. */
  made(thread: string): string[] {
    const before = this.began(thread);
    if (before === null || !this.host.library) return [];
    return this.courses().filter((name) => !before.includes(name) && this.built(name));
  }

  /** Files each library chat that has finished making one course under that course. */
  settle() {
    if (!this.host.library) return;
    for (const thread of this.ids(LIBRARY)) {
      const made = this.active.has(thread) ? [] : this.made(thread);
      // A course that may be another chat's waits for the learner to say.
      if (made.length === 1 && this.makers(made[0]).length === 1) this.refile(thread, resolve(this.host.library, made[0]));
    }
  }

  /** Where a chat is filed now: a library chat that moved into its course is read there. */
  private home(thread: string): string {
    if (this.ids(LIBRARY).includes(thread)) return LIBRARY;
    return Object.entries(this.config().courses).find(([, ids]) => ids.includes(thread))?.[0] ?? LIBRARY;
  }

  private owns(course: string, thread: string) {
    if (!this.ids(course).includes(thread)) throw new StudioError('unknown_studio_thread', `No Studio thread ${thread} for this course`);
  }

  /** Where a chat asked for from `course` is filed, refusing one that is another place's. The library page may still
   * show a chat the host has just filed under the course it made, until it follows. */
  private place(course: string, thread: string): string {
    const place = course === LIBRARY && this.began(thread) !== null ? this.home(thread) : course;
    this.owns(place, thread);
    return place;
  }

  /** Resumes a thread in this session, so its turns stream here; a loaded thread needs nothing. */
  private async load(course: string, thread: string): Promise<AgentSession> {
    const session = await this.server();
    if (this.owned.has(thread)) return session;
    await session.call('thread/resume', { ...this.threadSettings(course), threadId: thread, excludeTurns: true }).catch(fail);
    this.owned.add(thread);
    return session;
  }

  /** The course's threads the agent is working in or waiting on, and how many chats the course has; never starts it. */
  activity(course: string) {
    const ids = new Set(this.ids(course));
    return {
      running: [...this.active.keys()].filter((t) => ids.has(t)),
      waiting: [...this.pending.values()].map(([, e]) => e).filter((e) => ids.has(e.params.threadId)),
      chats: ids.size,
    };
  }

  async threads(course: string) {
    this.settle();
    const ids = this.ids(course);
    if (!ids.length) return [];
    const session = await this.server();
    const list = async (params: Record<string, unknown> = {}) => {
      const listed = await session.call('thread/list', { cwd: this.cwd(course), limit: 100, ...params }).catch(fail);
      return new Map<string, Thread>(((listed.data as Thread[]) ?? []).map((t) => [t.id, t]));
    };
    // Codex's own index answers at once; without it Codex first reads through every session saved on this computer,
    // which takes seconds once there are many. That is worth it only for a chat the index lacks, and once.
    let found = await list({ useStateDbOnly: true });
    const lacking = (t: string) => !found.has(t) && !this.owned.has(t) && !this.unlisted.has(t);
    if (ids.some(lacking)) {
      found = await list();
      for (const t of ids.filter(lacking)) this.unlisted.add(t);
    }
    return ids.filter((t) => found.has(t)).map((t) => summary(found.get(t)!, this.active.has(t)));
  }

  async history(course: string, thread: string) {
    const page = await this.turns(this.place(course, thread), thread);
    return {
      id: thread,
      turns: [...((page.data as unknown[]) ?? [])].reverse(),
      active_turn: this.active.get(thread) ?? null,
      pending: [...this.pending.values()].map(([, e]) => e).filter((e) => e.params.threadId === thread),
      courses_before: course === LIBRARY ? this.began(thread) : null,
    };
  }

  /** A chat's latest turns, read without resuming it: resuming makes this session the chat's only writer, so a chat
   * open in the Codex app could not be read here, and one only looked at here could not be continued there. */
  private async turns(course: string, thread: string): Promise<Record<string, any>> {
    const read = (session: AgentSession) => session.call('thread/turns/list', { threadId: thread, itemsView: 'full', sortDirection: 'desc', limit: HISTORY });
    const session = await this.server();
    if (!this.owned.has(thread)) {
      try {
        const page = await read(session);
        if (page.data?.length) return page;
      } catch (error) {
        if (!(error instanceof AgentError) || error.code !== 'studio_failed') fail(error);
      }
      // A chat this Codex reads only once it is loaded.
    }
    return read(await this.load(course, thread)).catch(fail);
  }

  private async start(course: string, text = ''): Promise<string> {
    const session = await this.server();
    const result = await session.call('thread/start', { ...this.threadSettings(course), ephemeral: false, serviceName: CLIENT }).catch(fail);
    const thread = result.thread.id as string;
    this.owned.add(thread);
    if (course === LIBRARY) {
      this.editing(() => {
        const data = this.config();
        // A course without a route that the message names is this chat's to make, though its folder is there already.
        data.began[thread] = this.courses().filter((name) => !names(text, name) || this.built(name));
        this.save(data);
      });
    }
    this.record(course, thread);
    this.publish('studio/threads', {});
    return thread;
  }

  /** Starts a turn with the learner's message, or steers the running one with it. A new chat's first message also has
   * its title written beside the turn. */
  async send(from: string, threadId: string | null, items: Record<string, unknown>[]) {
    const course = threadId === null ? from : this.place(from, threadId);
    await this.server(); // also learns whether Windows has Codex's sandbox
    if (this.unsandboxed && !this.access().full_access)
      throw new StudioError(
        'studio_needs_sandbox',
        "Codex's sandbox is not set up on this Windows computer. Set it up, or choose Full access to let Codex work without it.",
      );
    const fresh = threadId === null;
    const text = (items.find((i) => i.type === 'text' && !(i.text as string).startsWith(CONTEXT))?.text as string | undefined) ?? '';
    const thread = threadId ?? (await this.start(course, text));
    const session = await this.load(course, thread);
    const running = this.active.get(thread);
    if (running) {
      try {
        await session.call('turn/steer', { threadId: thread, input: items, expectedTurnId: running });
        return { thread, turn: running, steered: true };
      } catch (error) {
        if (!(error instanceof AgentError)) throw error;
        // the turn ended meanwhile: start the next
      }
    }
    const current = this.running();
    const params: Record<string, unknown> = { threadId: thread, input: items, effort: current.effort, ...this.policy(course) };
    if (current.model) params.model = current.model;
    const turn = ((await session.call('turn/start', params).catch(fail)).turn as { id: string }).id;
    if (this.ended.get(thread) !== turn) this.active.set(thread, turn);
    this.record(course, thread);
    if (fresh && text.trim()) void this.title(course, thread, text);
    return { thread, turn, steered: false };
  }

  /** Names a new chat from its first message: a short read-only turn on a side thread that is never saved, on the
   * small model at low effort, whose answer becomes the thread's name unless the learner named it first. */
  private async title(course: string, thread: string, text: string) {
    let side: string | null = null;
    try {
      const session = await this.server();
      const model = this.host.teacher().small_model || this.running().model;
      const started = await session.call('thread/start', {
        cwd: this.cwd(course),
        approvalPolicy: 'never',
        sandbox: 'read-only',
        ephemeral: true,
        serviceName: CLIENT,
        config: { model_reasoning_effort: 'low', web_search: 'disabled' },
        ...(model ? { model } : {}),
      });
      side = started.thread.id as string;
      let answer = '';
      const done = new Promise<void>((resolveDone, rejectDone) => {
        const timer = setTimeout(() => rejectDone(new Error('timeout')), TITLE_TIMEOUT * 1000);
        this.titling.set(side!, (method, params) => {
          if (method === 'item/completed' && params.item?.type === 'agentMessage') answer = params.item.text || answer;
          else if (method === 'turn/completed') {
            clearTimeout(timer);
            resolveDone();
          }
        });
      });
      // Python formats the prompt with str.format; the prompt is the only field, and a brace in it is kept as it is.
      const prompt = TITLE_PROMPT.replace('{prompt}', Array.from(text).slice(0, 2000).join(''));
      await session.call('turn/start', { threadId: side, effort: 'low', outputSchema: TITLE_SCHEMA, input: [{ type: 'text', text: prompt, text_elements: [] }] });
      await done;
      const parsed = JSON.parse(answer);
      const title = Array.from(String(parsed?.title || '').split(/\s+/).filter(Boolean).join(' ')).slice(0, 60).join('');
      if (title && !this.named.has(thread)) {
        await session.call('thread/name/set', { threadId: thread, name: title });
        this.publish('studio/threads', {});
      }
    } catch {
      // the chat keeps the start of its first message as its label
    } finally {
      if (side) {
        this.titling.delete(side);
        try {
          await this.session?.call('thread/unsubscribe', { threadId: side }, 5);
        } catch {
          // gone
        }
      }
    }
  }

  /** Waits until `ready()` holds or `seconds` pass, waking on each turn end or session stop. */
  private waitFor(ready: () => boolean, seconds: number): Promise<boolean> {
    if (ready()) return Promise.resolve(true);
    return new Promise((done) => {
      const wake = () => {
        if (!ready()) return;
        clearTimeout(timer);
        this.turnWaiters.delete(wake);
        done(true);
      };
      const timer = setTimeout(() => {
        this.turnWaiters.delete(wake);
        done(ready());
      }, seconds * 1000);
      this.turnWaiters.add(wake);
    });
  }

  /** Stops a thread's turn. A session that does not answer, or answers but never ends the turn, is hung: it is stopped,
   * and with it every turn it was running. Its chats are saved by the agent and carry on in the next session. */
  async interrupt(course: string, thread: string) {
    const session = await this.load(this.place(course, thread), thread);
    const turn = this.active.get(thread);
    if (turn) {
      try {
        await session.call('turn/interrupt', { threadId: thread, turnId: turn }, TIMEOUTS.stop);
      } catch (error) {
        if (error instanceof AgentError && error.code === 'studio_unanswered') {
          console.warn("Studio's Codex App Server did not answer Stop; restarting it");
          return this.restart(session, thread);
        }
        fail(error);
      }
      const ended = await this.waitFor(() => this.active.get(thread) !== turn || this.session !== session, TIMEOUTS.stop);
      if (!ended) {
        console.warn("Studio's Codex App Server did not end the turn it was told to stop; restarting it");
        return this.restart(session, thread);
      }
    }
    return { thread };
  }

  private async restart(session: AgentSession, thread: string) {
    this.exited(session, true);
    await session.close(true);
    return { thread, restarted: true };
  }

  /** Where files attached on the library page wait for the course a Studio chat makes. */
  intake(): string {
    if (!this.host.library) throw new StudioError('no_library', 'Studio on the library page needs the course library');
    return join(this.host.library, '.intake');
  }

  /** Files a library thread under the course it made. Filing it again is no change. */
  refile(thread: string, course: string) {
    return this.editing(() => {
      if (this.ids(course).includes(thread) && !this.ids(LIBRARY).includes(thread)) return { thread, course };
      this.owns(LIBRARY, thread);
      this.record(LIBRARY, thread, false);
      this.record(course, thread);
      this.disown([basename(course)], this.ids(LIBRARY));
      return { thread, course };
    });
  }

  async rename(course: string, thread: string, name: string) {
    this.owns(course, thread);
    this.named.add(thread);
    await (await this.server()).call('thread/name/set', { threadId: thread, name: Array.from(name.trim()).slice(0, 120).join('') }).catch(fail);
    this.publish('studio/threads', {});
    return { thread };
  }

  async archive(course: string, thread: string) {
    this.owns(course, thread);
    await (await this.server()).call('thread/archive', { threadId: thread }).catch(fail);
    this.owned.delete(thread);
    this.editing(() => {
      this.record(course, thread, false);
      const data = this.config();
      if (thread in data.began) {
        delete data.began[thread];
        this.save(data);
      }
    });
    this.publish('studio/threads', {});
    return { thread };
  }

  /** Sends the learner's answer to an approval or a question the agent is waiting on. */
  answer(request: string, body: { decision?: unknown; answers?: unknown }) {
    const waiting = this.pending.get(request);
    if (!waiting || !this.session) throw new StudioError('unknown_studio_request', 'Codex is no longer waiting for this answer');
    const [raw, entry] = waiting;
    const { method, params } = entry;
    let result: unknown;
    if (method === 'item/tool/requestUserInput') {
      const answers = (body.answers && typeof body.answers === 'object' ? body.answers : {}) as Record<string, unknown>;
      result = { answers: Object.fromEntries(Object.entries(answers).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [String(k), { answers: (v as unknown[]).map(String) }])) };
    } else {
      const decision = body.decision;
      if (typeof decision !== 'string' || !DECISIONS.has(decision))
        throw new StudioError('invalid_studio_answer', 'decision must be one of ' + [...DECISIONS].sort().join(', '));
      if (method === 'item/permissions/requestApproval') {
        const granted = Object.fromEntries(Object.entries((params.permissions as Record<string, unknown>) ?? {}).filter(([, v]) => v !== null));
        result = { permissions: decision.startsWith('accept') ? granted : {}, scope: decision === 'acceptForSession' ? 'session' : 'turn' };
      } else result = { decision };
    }
    this.pending.delete(request);
    this.session.respond(raw, result);
    this.publish('studio/resolved', { id: request });
    return { id: request };
  }

  // ---- the composer: skills for `$`, the course's files for `@`, and files the learner attaches ----

  async skills(course: string) {
    const listed = await (await this.server()).call('skills/list', { cwds: [this.cwd(course)] }).catch(fail);
    const skills: { name: string; path: string; title: string; description: string }[] = [];
    for (const entry of (listed.data as Record<string, any>[]) ?? []) {
      for (const skill of entry.skills ?? []) {
        const face = skill.interface ?? {};
        if ((skill.enabled ?? true) && !skills.some((s) => s.name === skill.name))
          skills.push({
            name: skill.name,
            path: skill.path,
            title: face.displayName || skill.name,
            description: face.shortDescription || skill.shortDescription || skill.description || '',
          });
      }
    }
    return skills;
  }

  async search(course: string, query: string) {
    const root = course === LIBRARY ? this.host.library! : course;
    const found = await (await this.server()).call('fuzzyFileSearch', { query, roots: [root], cancellationToken: null }).catch(fail);
    const files: { name: string; path: string; absolute: string }[] = [];
    for (const match of (found.files as Record<string, any>[]) ?? []) {
      const path = String(match.path).replaceAll('\\', '/');
      const parts = path.split('/').filter(Boolean);
      const name = parts.at(-1) ?? path;
      // The course database, its backups and hidden files are the app's, not material; a learner's own database is.
      if (parts.length && (parts[0].startsWith('.') || parts[0] === 'backups' || name.startsWith('course.sqlite3'))) continue;
      files.push({ name: match.file_name || name, path: parts.join('/'), absolute: join(match.root || course, ...parts) });
    }
    return files.slice(0, 30);
  }

  /** Copies an attached file into the course's `inputs/` folder, where the skill registers sources from, or into
   * `folder` (the library's intake, before a course exists); the path returned is relative to `course`. */
  static async upload(course: string, rawName: string, body: ReadableStream<Uint8Array> | null, folder?: string) {
    const name = basename(String(rawName ?? '').replaceAll('\0', '').replaceAll('\\', '/')).trim();
    if (!name || name.startsWith('.')) throw new StudioError('invalid_studio_file', 'The file needs a name');
    const target = folder ?? join(course, 'inputs');
    mkdirSync(target, { recursive: true });
    const suffix = extname(name);
    const stem = name.slice(0, name.length - suffix.length);
    let path = '';
    let fd = -1;
    for (let n = 1; ; n++) {
      // Claiming the name and creating the file are one step, so a concurrent upload of the same name takes the next.
      path = join(target, n === 1 ? name : `${stem} (${n})${suffix}`);
      try {
        fd = openSync(path, 'wx');
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    let size = 0;
    try {
      if (body) {
        for await (const chunk of body) {
          size += chunk.length;
          if (size > LIMITS.upload) throw new StudioError('invalid_studio_file', 'Files larger than 200 MB cannot be attached');
          writeSync(fd, chunk);
        }
      }
      closeSync(fd);
    } catch (error) {
      try {
        closeSync(fd);
      } catch {
        // closed
      }
      rmSync(path, { force: true });
      throw error;
    }
    return { name: basename(path), path: relative(course, path).split(sep).join('/'), absolute: path };
  }
}
