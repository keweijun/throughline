// Owned Codex App Server transport. Never writes teacher-generated lecture files.
import { accessSync, constants, cpSync, existsSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { spawnLines, type Child } from '../platform/spawn.ts';
import type { ModelRunner, Prompt, RunOptions } from './runner.ts';

const CLIENT = 'throughline'; // also the originator of the teaching threads it starts
const ORIGINATORS = [CLIENT, 'guided_learning']; // guided_learning: the client's name before 0.66, whose threads are still swept
export const NOT_FOUND =
  'Codex was not found. Install Codex (the codex command or the Codex app), or set CODEX_CLI_PATH to where it ' +
  'is, then try again.';
const INITIALIZE = { clientInfo: { name: CLIENT, version: '0.2.0' }, capabilities: { experimentalApi: true } };

// Messages are JSON of whatever shape Codex sends; every field is checked where it is read.
type Message = Record<string, any>;

/** The per-user folder for settings (ported from throughline/server/settings.py `config_dir`). Before 0.66 it was named
 * guided-learning; the first run without this folder copies that one here and leaves it in place, so going back a
 * version still finds its files. */
export function configDir(): string {
  const base =
    process.platform === 'win32' && process.env.APPDATA
      ? process.env.APPDATA
      : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const folder = join(base, 'throughline');
  const previous = join(base, 'guided-learning');
  if (!existsSync(folder) && isDir(previous)) {
    const staging = join(base, `.throughline.${process.pid}.copying`);
    try {
      cpSync(previous, staging, { recursive: true, filter: (source) => !/\.(lock|tmp)$/.test(basename(source)) });
      renameSync(staging, folder);
    } catch {
      // another first run got there first, or the copy failed: carry on with what is there
      rmSync(staging, { recursive: true, force: true });
    }
  }
  return folder;
}

/** The per-user settings file: THROUGHLINE_CONFIG, else settings.json in the config folder. */
export function settingsPath(): string {
  return process.env.THROUGHLINE_CONFIG || join(configDir(), 'settings.json');
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function usable(path: unknown): path is string {
  if (typeof path !== 'string' || !isAbsolute(path) || !isFile(path)) return false;
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function normcase(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase().replaceAll('/', '\\') : path;
}

/** The codex binary named by CODEX_CLI_PATH, else the one on PATH, as an absolute path when it can be resolved. */
function explicitOrOnPath(): string | null {
  const named = process.env.CODEX_CLI_PATH;
  if (named) return Bun.which(named) || named;
  return Bun.which('codex');
}

/** What setup recorded about codex in the per-user settings: its path, and the folders it needs on PATH to run. */
function saved(): [string | null, string[]] {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(settingsPath(), 'utf-8'));
  } catch {
    return [null, []];
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [null, []];
  const { codex_path: path, codex_path_dirs: folders } = data as Message;
  const dirs = Array.isArray(folders) ? folders.filter((f): f is string => typeof f === 'string' && isAbsolute(f)) : [];
  return [usable(path) ? path : null, dirs];
}

/** The codex binary setup found, saved in the per-user settings, while it is still there and executable. */
export function savedCodex(): string | null {
  return saved()[0];
}

/** The codex binary: CODEX_CLI_PATH, then PATH, then where setup last found it, then the copy bundled with the Codex
 * desktop app. The host's own PATH is never changed, so a codex setup saves later is found without a restart. */
export function findCodex(): string | null {
  const found = explicitOrOnPath();
  if (found) return found;
  const setup = savedCodex();
  if (setup) return setup;
  const bundled = ['/Applications/Codex.app/Contents/Resources/codex', join(homedir(), 'Applications/Codex.app/Contents/Resources/codex')];
  if (process.env.LOCALAPPDATA) {
    // The Windows app unpacks its CLI into a per-version folder; prefer the newest.
    const windows = join(process.env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
    let versions: string[] = [];
    try {
      versions = readdirSync(windows)
        .map((name) => join(windows, name, 'codex.exe'))
        .filter(isFile);
    } catch {
      // no app installed
    }
    versions.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
    bundled.push(...versions, join(windows, 'codex.exe'));
  }
  return bundled.find(isFile) ?? null;
}

/** The environment for a Codex process started from `executable`: undefined (the host's own) unless it is the codex
 * setup saved, whose folder and the folders setup recorded for it (its `node`) are added to that process's PATH only,
 * since the launcher's PATH may have neither. Every Codex process Throughline starts gets its environment from here. */
export function codexEnv(executable: string | undefined): Record<string, string | undefined> | undefined {
  const [setup, folders] = saved();
  if (!setup || !executable || normcase(resolve(executable)) !== normcase(setup)) return undefined;
  const path = process.env.PATH ?? '';
  const have = new Set(path.split(delimiter).filter(Boolean).map(normcase));
  const extra: string[] = [];
  for (const folder of [dirname(setup), ...folders]) {
    if (!have.has(normcase(folder))) {
      have.add(normcase(folder));
      extra.push(folder);
    }
  }
  return extra.length ? { ...process.env, PATH: [path, ...extra].filter(Boolean).join(delimiter) } : undefined;
}

/** The command that starts Codex's App Server. */
export function appServer(): string[] {
  return [findCodex() || 'codex', 'app-server', '--stdio'];
}

/** The human-readable text of a JSON-RPC or turn error, if Codex sent one. */
function message(error: unknown): string {
  if (error && typeof error === 'object' && !Array.isArray(error)) {
    const e = error as Message;
    return String(e.message || e.error || '').trim();
  }
  return String(error || '').trim();
}

function explain(summary: string, detail: string): string {
  return detail ? `${summary}: ${detail}` : summary;
}

/** What a learner can do about a turn Codex refused, by the reason it gives (`codexErrorInfo` of a TurnError). */
export const ADVICE: Record<string, string> = {
  usageLimitExceeded: 'Your Codex usage limit is reached. Lessons continue once it resets; Codex shows when.',
  sessionBudgetExceeded: 'Your Codex usage limit is reached. Lessons continue once it resets; Codex shows when.',
  rateLimitExceeded: 'Codex is getting too many requests right now. Try again in a minute.',
  serverOverloaded: 'Codex is busy right now. Try again in a minute.',
  unauthorized: 'Codex is not signed in. Sign in in the Codex app, or run "codex login", then try again.',
  modelNotFound: 'Your Codex account cannot use the chosen model. Choose another one in Settings.',
};

/** A sentence on what to do about a Codex error, or '' when Codex gave no known reason. */
function advice(error: unknown): string {
  const info = error && typeof error === 'object' && !Array.isArray(error) ? (error as Message).codexErrorInfo : undefined;
  if (info && typeof info === 'object' && !Array.isArray(info) && ('httpConnectionFailed' in info || 'responseStreamConnectionFailed' in info))
    return 'Codex could not reach OpenAI. Check your internet connection, then try again.';
  return typeof info === 'string' && Object.hasOwn(ADVICE, info) ? ADVICE[info] : '';
}

/** The error a failed turn reports: advice the learner can act on first, then what Codex said. */
export function failed(summary: string, error: unknown, fallback = ''): string {
  const detail = message(error) || fallback;
  const tip = advice(error);
  return tip && detail ? `${tip} (${detail})` : tip || explain(summary, detail);
}

function timeoutError(text: string): Error {
  const error = new Error(text);
  error.name = 'TimeoutError';
  return error;
}

const now = () => performance.now() / 1000; // seconds, monotonic

/** stdout as parsed messages, read as they come so a turn can wait with a timeout; null marks the end. */
class Inbox {
  private items: (Message | null)[] = [];
  private wake: (() => void) | null = null;

  constructor(child: Child) {
    (async () => {
      try {
        for await (const line of child.lines()) {
          try {
            const value = JSON.parse(line);
            if (value && typeof value === 'object' && !Array.isArray(value)) this.put(value);
          } catch {
            // not JSON: Codex's stray output
          }
        }
      } catch {
        // the pipe broke: the process is gone
      }
      this.put(null);
    })();
  }

  private put(value: Message | null) {
    this.items.push(value);
    this.wake?.();
  }

  /** The next message, null at the end, or undefined when none came within `seconds`. */
  async get(seconds = 0.1): Promise<Message | null | undefined> {
    if (!this.items.length) {
      await new Promise<void>((done) => {
        const timer = setTimeout(done, seconds * 1000);
        this.wake = () => {
          clearTimeout(timer);
          done();
        };
      });
      this.wake = null;
    }
    return this.items.length ? this.items.shift() : undefined;
  }
}

/** The environment a Codex process gets: the host's as it is now (Bun alone would pass the one it started with). */
function environment(executable: string | undefined): Record<string, string | undefined> {
  return codexEnv(executable) ?? { ...process.env };
}

/** Start Codex's App Server; its stderr tail goes into errors and the log. */
function start(command: string[], cwd?: string): Child {
  try {
    return spawnLines(command, { cwd, env: environment(command[0]) });
  } catch {
    throw new Error(NOT_FOUND);
  }
}

function tracked(child: Child): { child: Child; running: () => boolean } {
  let running = true;
  child.exited.then(
    () => (running = false),
    () => (running = false),
  );
  return { child, running: () => running };
}

async function exitsWithin(child: Child, seconds: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const done = await Promise.race([
    child.exited.then(() => true),
    new Promise<boolean>((r) => (timer = setTimeout(() => r(false), seconds * 1000))),
  ]);
  clearTimeout(timer);
  return done;
}

/** What Codex wrote to stderr, waiting briefly for the last of it, as Python's Tail.text does. */
async function stderrLines(child: Child): Promise<string[]> {
  await exitsWithin(child, 0.5);
  return child
    .stderrTail()
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.trimEnd());
}

/** Record the stderr tail with what went wrong, if Codex wrote anything. */
async function logTail(child: Child, what: string) {
  const text = (await stderrLines(child)).join('\n');
  if (text) console.warn(`${what}; Codex wrote:\n${text}`);
}

/** Close stdin and wait briefly; a process that will not leave is killed. */
async function finish(child: Child) {
  child.closeInput();
  if (!(await exitsWithin(child, 2))) {
    child.kill('SIGKILL');
    await child.exited;
  }
}

export interface ModelInfo {
  id: string;
  name: string;
  description: string;
  default: boolean;
  tiers: { id: string; name: string; description: string }[];
  efforts: string[];
}

/** The models the signed-in Codex account can use, from the App Server's paginated model/list. */
export async function listModels(command?: string[], timeout = 20): Promise<ModelInfo[]> {
  command = command ?? appServer();
  const child = start(command);
  const incoming = new Inbox(child);
  const send = (value: Message) => child.writeLine(JSON.stringify(value));
  let models: ModelInfo[] = [];
  let request = 1;
  const deadline = now() + timeout;
  try {
    send({ id: request, method: 'initialize', params: INITIALIZE });
    while (now() < deadline) {
      const event = await incoming.get();
      if (event === undefined) continue;
      if (event === null)
        throw new Error(explain('Codex closed before listing models', (await stderrLines(child)).at(-1) ?? ''));
      if (event.id !== request || 'method' in event) continue;
      if ('error' in event) throw new Error(failed('Codex could not list models; check CLI authentication', event.error));
      const result: Message = event.result || {};
      if (request === 1) {
        send({ method: 'initialized', params: {} });
      } else {
        models = models.concat(
          ((result.data ?? []) as Message[])
            .filter((m) => !m.hidden)
            .map((m) => ({
              id: m.id,
              name: m.displayName || m.id,
              description: m.description || '',
              default: Boolean(m.isDefault),
              tiers: ((m.serviceTiers || []) as Message[]).map((t) => ({ id: t.id, name: t.name || t.id, description: t.description || '' })),
              efforts: ((m.supportedReasoningEfforts || []) as Message[]).map((e) => e.reasoningEffort),
            })),
        );
        if (!result.nextCursor) return models;
      }
      request += 1;
      send({ id: request, method: 'model/list', params: result.nextCursor ? { cursor: result.nextCursor } : {} });
    }
    throw timeoutError('Codex took too long to list models');
  } catch (error) {
    await logTail(child, `Listing models failed (${(error as Error).message})`);
    throw error;
  } finally {
    await finish(child);
  }
}

/** Delete saved threads, and with `sweepBefore` (a Unix time) also the empty teaching threads this app left in `cwd`
 * before then, say after a crash. Best effort: Codex may be gone or busy. */
export async function tidy(command: string[], cwd: string, remove: string[] = [], sweepBefore: number | null = null, timeout = 20) {
  let child: Child;
  try {
    child = spawnLines(command, { cwd, env: environment(command[0]) });
  } catch {
    return;
  }
  const incoming = new Inbox(child);
  const deadline = now() + timeout;
  const call = async (request: number, method: string, params: Message): Promise<Message | undefined> => {
    child.writeLine(JSON.stringify({ id: request, method, params }));
    while (now() < deadline) {
      const event = await incoming.get();
      if (event === undefined) continue;
      if (event === null) throw new Error('Codex closed');
      if (event.id === request && !('method' in event)) return event.result;
    }
    throw new Error('Codex did not answer');
  };
  try {
    await call(1, 'initialize', INITIALIZE);
    child.writeLine(JSON.stringify({ method: 'initialized', params: {} }));
    const ids = [...remove];
    if (sweepBefore !== null) {
      // idle threads are archived; one a crash interrupted is not
      for (const [n, archived] of [false, true].entries()) {
        const listed = (await call(2 + n, 'thread/list', { cwd, limit: 100, archived })) || {};
        for (const t of (listed.data ?? []) as Message[]) {
          if (ORIGINATORS.includes(t.originator) && !t.ephemeral && (t.createdAt || 0) < sweepBefore && !ids.includes(t.id))
            ids.push(t.id);
        }
      }
    }
    for (const [n, thread] of ids.entries()) await call(10 + n, 'thread/delete', { threadId: thread });
  } catch {
    // best effort
  } finally {
    await finish(child);
  }
}

/** Which saved threads fit a turn: course folder, model and service tier. */
export type ThreadKey = [cwd: string, model: string | null, tier: string | null];

/** Saved Codex threads for teaching turns, kept per course folder, model and service tier. The model's prompt cache is
 * keyed by thread, so turns that reuse a thread reuse the cached developer instructions of the turn before. Every turn
 * is reverted when it ends, so a thread lent out carries no history (ADR 0002), and archived, so idle threads stay out
 * of the learner's Codex session list. Idle threads are deleted once the cache has expired, beyond a few per key, and
 * when the course closes; a restarted host deletes those a crash left behind. */
export class SavedThreads {
  static IDLE = 900; // seconds; longer than the cache keeps a prefix
  static SPARE = 3;

  idle = new Map<string, { key: ThreadKey; threads: [id: string, releasedAt: number][] }>();
  swept = new Set<string>();
  enabled = true;
  started = Date.now() / 1000;
  /** Deletions running in the background, so tests and shutdown can wait for them. */
  readonly pending = new Set<Promise<void>>();

  /** Forget every thread and start afresh, as a new host would (for tests). */
  reset() {
    this.idle.clear();
    this.swept.clear();
    this.enabled = true;
    this.started = Date.now() / 1000;
  }

  /** Waits for the background deletions running now. */
  async drain() {
    await Promise.all([...this.pending]);
  }

  private later(command: string[], cwd: string, remove: string[] = [], sweep = false) {
    if (!remove.length && !sweep) return;
    const work = tidy(command, cwd, [...remove], sweep ? this.started : null).finally(() => this.pending.delete(work));
    this.pending.add(work);
  }

  /** A thread to resume for `key`, or null to start one. */
  take(key: ThreadKey, command: string[]): string | null {
    const sweep = !this.swept.has(key[0]);
    this.swept.add(key[0]);
    const at = Date.now() / 1000;
    const id = JSON.stringify(key);
    const all = this.idle.get(id)?.threads ?? [];
    const fresh = all.filter(([, released]) => at - released < SavedThreads.IDLE);
    const stale = all.filter(([, released]) => at - released >= SavedThreads.IDLE).map(([t]) => t);
    const thread = fresh.length ? fresh.pop()![0] : null;
    this.idle.set(id, { key, threads: fresh });
    this.later(command, key[0], stale, sweep);
    return thread;
  }

  give(key: ThreadKey, thread: string, command: string[]) {
    const id = JSON.stringify(key);
    const entry = this.idle.get(id) ?? { key, threads: [] };
    this.idle.set(id, entry);
    entry.threads.push([thread, Date.now() / 1000]);
    const extra = entry.threads.splice(0, Math.max(0, entry.threads.length - SavedThreads.SPARE)).map(([t]) => t);
    this.later(command, key[0], extra);
  }

  /** Delete a thread that cannot be lent again (its turn failed or was not reverted). */
  drop(key: ThreadKey, thread: string, command: string[]) {
    this.later(command, key[0], [thread]);
  }

  /** Delete the idle threads of a course folder, waiting briefly: the course is closing. */
  async close(cwd: string, command?: string[]) {
    const ids: string[] = [];
    for (const [id, entry] of [...this.idle]) {
      if (entry.key[0] !== String(cwd)) continue;
      ids.push(...entry.threads.map(([t]) => t));
      this.idle.delete(id);
    }
    if (ids.length) await tidy(command ?? appServer(), cwd, ids, null, 5);
  }
}

export const THREADS = new SavedThreads();

export interface CodexOptions {
  model?: string | null;
  effort?: string;
  command?: string[] | null;
  timeout?: number;
  idleTimeout?: number;
  serviceTier?: string | null;
}

/** One Codex thread per turn: a saved thread lent from THREADS for a teaching prompt, otherwise an ephemeral one.
 * A turn fails when Codex stays silent for `idleTimeout` seconds, or, however lively, runs past the `timeout` cap. */
export class CodexRunner implements ModelRunner {
  model: string | null;
  effort: string;
  command: string[] | null;
  timeout: number;
  idleTimeout: number;
  serviceTier: string | null;

  constructor({ model = null, effort = 'medium', command = null, timeout = 3600, idleTimeout = 300, serviceTier = null }: CodexOptions = {}) {
    this.model = model;
    this.effort = effort;
    this.command = command;
    this.timeout = timeout;
    this.idleTimeout = idleTimeout;
    this.serviceTier = serviceTier;
  }

  async run(prompt: Prompt, { cwd, emit, signal, images = [] }: RunOptions): Promise<void> {
    const command = this.command ?? appServer();
    // A teaching prompt's instructions go into a saved thread lent for this turn, so the prompt cache can reuse them.
    const instructions = prompt.instructions;
    const text = prompt.request;
    const pooled = instructions !== null && THREADS.enabled;
    const key: ThreadKey = [String(cwd), this.model, this.serviceTier];
    let saved = pooled ? THREADS.take(key, command) : null;
    const { child, running } = tracked(start(command, cwd));
    const incoming = new Inbox(child);
    const send = (value: Message) => child.writeLine(JSON.stringify(value));
    let threadId: string | null = null;
    let turnId: string | null = null;
    const phases: Record<string, unknown> = {};
    const chunks: Record<string, string> = {};
    const finals: Record<string, string> = {};
    const usage: Record<string, number> = {};
    const order: string[] = [];
    let interruptedAt: number | null = null;
    const started = now();
    let lastHeard = started;
    let lastError: unknown = {};
    let settled = false;
    let thread: Message = {};

    /** Revert the finished turn and archive the thread, which keeps it out of the learner's Codex session list, so it
     * can be lent again; or have it deleted. */
    const settle = async () => {
      send({ id: 5, method: 'thread/revert', params: { threadId, beforeTurnId: turnId } });
      const deadline = now() + 10;
      while (now() < deadline) {
        const event = await incoming.get();
        if (event === undefined) continue;
        if (event === null) break;
        if (event.id === 5 && !('method' in event)) {
          if ('result' in event) {
            send({ id: 7, method: 'thread/archive', params: { threadId } });
            continue;
          }
          if (event.error?.code === -32601) THREADS.enabled = false; // this Codex cannot revert: lend no more threads
          break;
        }
        if (event.id === 7 && !('method' in event)) return THREADS.give(key, threadId!, command); // an unarchived thread is still lent, only listed
      }
      THREADS.drop(key, threadId!, command);
    };

    try {
      send({ id: 1, method: 'initialize', params: INITIALIZE });
      while (now() - started < this.timeout) {
        if (now() - lastHeard > this.idleTimeout) throw timeoutError(`Codex sent nothing for ${this.idleTimeout} seconds`);
        if (signal.aborted && interruptedAt === null) {
          if (!(threadId && turnId)) return;
          send({ id: 4, method: 'turn/interrupt', params: { threadId, turnId } });
          interruptedAt = now();
        }
        if (interruptedAt !== null && now() - interruptedAt > 10) return;
        const event = await incoming.get();
        if (event === undefined) continue;
        lastHeard = now();
        if (event === null)
          throw new Error(failed('Model connection closed before completion', lastError, (await stderrLines(child)).at(-1) ?? ''));
        if (event.error && event.id === 2 && saved) {
          THREADS.drop(key, saved, command); // gone or unusable: start another
          saved = null;
          send({ id: 2, method: 'thread/start', params: { ...thread, ephemeral: false } });
          continue;
        }
        if (event.error && [1, 2, 3].includes(event.id))
          throw new Error(
            failed('Codex rejected initialization or generation; check CLI authentication and model configuration', event.error),
          );
        if (event.id === 1 && 'result' in event) {
          send({ method: 'initialized', params: {} });
          thread = { cwd: String(cwd), approvalPolicy: 'never', sandbox: 'read-only', config: { model_reasoning_effort: this.effort } };
          if (this.model) thread.model = this.model;
          if (this.serviceTier) thread.serviceTier = this.serviceTier;
          if (instructions !== null) thread.developerInstructions = instructions;
          if (saved) {
            // An idle thread is archived, and Codex resumes only unarchived ones.
            send({ id: 6, method: 'thread/unarchive', params: { threadId: saved } });
          } else {
            send({ id: 2, method: 'thread/start', params: { ...thread, ephemeral: !pooled } });
          }
        } else if (event.id === 6 && !('method' in event)) {
          send({ id: 2, method: 'thread/resume', params: { ...thread, threadId: saved, excludeTurns: true } });
        } else if (event.id === 2 && 'result' in event) {
          threadId = event.result.thread.id;
          const params: Message = {
            threadId,
            effort: this.effort,
            input: [{ type: 'text', text }, ...images.map((p) => ({ type: 'localImage', path: String(p) }))],
          };
          if (this.model) params.model = this.model;
          if (signal.aborted) return;
          send({ id: 3, method: 'turn/start', params });
        } else if (event.id === 3 && 'result' in event) {
          turnId = event.result.turn.id;
        }
        const method: unknown = event.method;
        const params: Message = event.params ?? {};
        if ('id' in event && method)
          send({ id: event.id, error: { code: -32601, message: 'Interactive tool requests are unavailable' } });
        if (('threadId' in params ? params.threadId : threadId) !== threadId) continue;
        if (method === 'error' && message(params.error)) lastError = params.error;
        if (method === 'turn/started') turnId = params.turn.id;
        if (('turnId' in params ? params.turnId : turnId) !== turnId) continue;
        if (method === 'item/started' || method === 'item/completed') {
          const item: Message = params.item;
          if (item.type === 'agentMessage') {
            const iid: string = item.id;
            if (!order.includes(iid)) order.push(iid);
            phases[iid] = item.phase;
            if (method === 'item/completed' && (phases[iid] === 'partial_answer' || phases[iid] === 'final_answer')) {
              finals[iid] = item.text ?? '';
              if (phases[iid] === 'final_answer')
                emit({ kind: 'final', text: order.filter((k) => k in finals).map((k) => finals[k]).join('\n\n') });
            }
          }
        }
        if (method === 'thread/tokenUsage/updated') {
          // One update per model request; `last` is that request, so a turn's usage is their sum.
          for (const [name, value] of Object.entries(params.tokenUsage.last as Message))
            if (Number.isInteger(value)) usage[name] = (usage[name] ?? 0) + (value as number);
        }
        if (method === 'item/agentMessage/delta') {
          const iid: string = params.itemId;
          const delta: string = params.delta ?? '';
          chunks[iid] = (chunks[iid] ?? '') + delta;
          if ((phases[iid] === 'partial_answer' || phases[iid] === 'final_answer') && !signal.aborted) emit({ kind: 'delta', text: delta });
        }
        if (method === 'turn/completed') {
          if (signal.aborted) return;
          if (params.turn.status !== 'completed')
            throw new Error(failed('Model turn did not complete successfully', params.turn.error || lastError));
          if (!Object.keys(finals).some((k) => phases[k] === 'final_answer'))
            throw new Error('Model finished without an authoritative final answer');
          emit(Object.keys(usage).length ? { kind: 'complete', usage } : { kind: 'complete' });
          if (pooled) {
            settled = true;
            await settle();
          }
          return;
        }
      }
      throw timeoutError('Model generation exceeded time limit');
    } catch (error) {
      await logTail(child, `A teaching turn failed (${(error as Error).message})`);
      throw error;
    } finally {
      if (pooled && threadId && !settled) THREADS.drop(key, threadId, command);
      if (signal.aborted && running()) child.kill('SIGTERM');
      child.closeInput();
      if (!(await exitsWithin(child, 2))) {
        child.kill('SIGTERM');
        if (!(await exitsWithin(child, 5))) {
          child.kill('SIGKILL');
          await child.exited;
        }
      }
    }
  }
}
