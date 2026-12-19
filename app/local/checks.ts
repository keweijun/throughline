// What Throughline needs from outside itself, checked the same way by `throughline doctor` and the library
// (throughline/checks.py, ADR 0017). Cheap checks run every time they are asked; the probe sends Codex one tiny turn on
// a small model and waits for the reply, so the library runs it at most once per host and keeps the result.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Hono } from 'hono';
import { CodexRunner, codexEnv, findCodex, listModels } from '../core/model/codex';
import { Prompt } from '../core/model/runner';
import { DEFAULT_SMALL_MODEL, smallModel, type TeacherSettings } from './settings';

export const PROBE = 'Reply with the single word OK.';

const LABELS: Record<string, string> = { codex: 'Codex', answers: 'Codex answers' };
const FIXES: Record<string, string> = {
  codex: 'Install Codex (the desktop app or the CLI: https://learn.chatgpt.com/docs/codex/cli), or set CODEX_CLI_PATH',
  answers: 'Check that `codex` works in a terminal (signed in, or with an API key).',
};

export type Check = { id: string; ok: boolean; label: string; detail: string; fix: string; [extra: string]: unknown };

export function result(id: string, ok: boolean, detail = '', extra: Record<string, unknown> = {}): Check {
  return { id, ok, label: LABELS[id], detail, fix: ok ? '' : FIXES[id], ...extra };
}

/** Codex found, and `codex --version` answers. */
export async function codexFound(): Promise<Check> {
  const path = findCodex();
  if (!path) return result('codex', false);
  try {
    const proc = Bun.spawn([path, '--version'], { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', env: codexEnv(path) as Record<string, string> | undefined, windowsHide: true });
    const timer = setTimeout(() => proc.kill(), 15_000);
    const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    clearTimeout(timer);
    return code === 0 ? result('codex', true, `${out.trim()} (${path})`) : result('codex', false, path);
  } catch {
    return result('codex', false, path);
  }
}

export async function codexChecks(): Promise<Check[]> {
  return [await codexFound()];
}

/** The small model the settings name when set; else Throughline's default when this account offers it; else a small
 * "luna" model it offers; else the teacher's or Codex's default. */
export async function probeModel(settings: TeacherSettings | null, models: () => Promise<{ id: string }[]> = listModels as never): Promise<string | null> {
  let current: ReturnType<TeacherSettings['current']> | Record<string, string> = {};
  try {
    current = settings ? settings.current() : {};
  } catch {
    current = {};
  }
  if ((current as { small_model?: string }).small_model) return smallModel(current as never);
  let offered: string[] = [];
  try {
    offered = (await models()).map((m) => m.id);
  } catch {
    offered = [];
  }
  if (offered.includes(DEFAULT_SMALL_MODEL)) return DEFAULT_SMALL_MODEL;
  return offered.find((m) => m.includes('luna')) ?? ((current as { model?: string }).model || null);
}

/** Sends one tiny turn and waits for a reply; the result names the model used and the seconds it took. */
export async function codexAnswers(model: string | null, runner?: { run: CodexRunner['run'] }): Promise<Check> {
  const started = performance.now();
  const cwd = mkdtempSync(join(tmpdir(), 'throughline-probe-'));
  let error = '';
  try {
    let replied = false;
    const run = runner ?? new CodexRunner({ model, effort: 'low', timeout: 60, idleTimeout: 30 });
    await run.run(new Prompt(null, PROBE), { cwd, emit: (e) => (replied ||= e.kind === 'final'), signal: new AbortController().signal });
    if (!replied) error = 'Codex finished without a reply';
  } catch (e) {
    error = (e as Error).message || String(e);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  const seconds = Math.round((performance.now() - started) / 100) / 10;
  error = error.split(/\s+/).filter(Boolean).join(' ');
  if (error.length > 300) error = error.slice(0, 297) + '...';
  return result('answers', !error, error, { model: model ?? 'Codex default', seconds });
}

/** What the library shows about Codex: cheap checks every time; the probe in the background, once per host, kept until
 * `again()`. */
export class CodexStatus {
  private answer: Check | null = null;
  private checking = false;
  private started = false;
  constructor(
    private cheap: () => Promise<Check[]> = codexChecks,
    private probe: () => Promise<Check> = async () => codexAnswers(await probeModel(null)),
  ) {}

  private start(): void {
    if (this.checking) return;
    this.checking = this.started = true;
    this.probe()
      .catch((e) => result('answers', false, `${(e as Error).name}: ${(e as Error).message}`))
      .then((answer) => {
        this.answer = answer;
        this.checking = false;
      });
  }

  async view() {
    const found = await this.cheap();
    const ok = found.every((c) => c.ok);
    if (ok && !this.started) this.start();
    return { checks: [...found, ...(this.answer && ok ? [this.answer] : [])], checking: this.checking };
  }

  async again() {
    if ((await this.cheap()).every((c) => c.ok)) this.start();
    return this.view();
  }
}

export function checkRoutes(app: Hono<any>, status: CodexStatus): void {
  app.get('/api/checks', async (c) => c.json(await status.view()));
  app.post('/api/checks', async (c) => c.json(await status.again()));
}
