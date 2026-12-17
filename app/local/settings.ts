// Settings that apply to every course, kept per user outside the library (throughline/server/settings.py): the teacher
// model, effort and small model (settings.json), and what the learner has dismissed for good (seen.json). Served under
// /api/settings, /api/models and /api/seen, as today.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import type { Hono } from 'hono';
import { configDir, settingsPath, listModels } from '../core/model/codex';
import { OperationError } from '../core/course/records';
import { locked, readJson, writeJson } from './userfiles';

/** The reasoning efforts Throughline offers, lowest first; each model offers its own subset. Codex's `ultra` is left out. */
export const EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
export const DEFAULT_SMALL_MODEL = 'gpt-6.1-terra';
export const SAME_AS_TEACHER = 'teacher';

export type Teacher = { model: string; small_model: string; effort: string; small_effort: string; service_tier: string };

const str = (v: unknown) => (v === undefined || v === null ? '' : String(v)).trim();

function clean(model: unknown, effort: unknown, smallModel?: unknown, serviceTier?: unknown, smallEffort?: unknown): Teacher {
  const e = str(effort) || 'medium';
  const se = str(smallEffort);
  if (!EFFORTS.includes(e) || (se && !EFFORTS.includes(se))) throw new OperationError('invalid_settings', `Reasoning effort must be one of ${EFFORTS.join(', ')}`);
  return { model: str(model), small_model: str(smallModel), effort: e, small_effort: se, service_tier: str(serviceTier) };
}

/** background.small_model: the learner's choice, the teacher's model on request, else the default. */
export function smallModel(settings: Teacher): string | null {
  if (settings.small_model === SAME_AS_TEACHER) return settings.model || null;
  return settings.small_model || DEFAULT_SMALL_MODEL;
}

/** The teacher settings. Command-line values apply to one run without being saved. */
export class TeacherSettings {
  private override: Partial<Teacher>;
  constructor(
    readonly path: string = settingsPath(),
    override: Partial<Teacher> = {},
  ) {
    this.override = Object.fromEntries(Object.entries(override).filter(([, v]) => v)) as Partial<Teacher>;
    if (Object.keys(this.override).length) clean(this.override.model, this.override.effort, this.override.small_model, this.override.service_tier, this.override.small_effort);
  }

  private saved(): Teacher {
    let text: string | null = null;
    try {
      text = readFileSync(this.path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return clean('', 'medium');
      throw new OperationError('invalid_settings', `Could not read teacher settings at ${this.path}`);
    }
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(text!);
    } catch {
      throw new OperationError('invalid_settings', `Could not read teacher settings at ${this.path}`);
    }
    return clean(data.model, data.effort, data.small_model, data.service_tier, data.small_effort);
  }

  current(): Teacher {
    return { ...this.saved(), ...this.override };
  }

  public(): Teacher & { overridden: boolean; path: string } {
    return { ...this.current(), overridden: Object.keys(this.override).length > 0, path: this.path };
  }

  save(body: Record<string, unknown>) {
    const data = clean(body.model, body.effort, body.small_model, body.service_tier, body.small_effort);
    writeJson(this.path, data);
    this.override = {};
    return this.public();
  }
}

/** What this learner has dismissed for good, such as one-time hints; saved per user beside the settings. */
export class Seen {
  constructor(readonly path: string = join(configDir(), 'seen.json')) {}
  all(): string[] {
    const data = readJson(this.path);
    return Array.isArray(data?.seen) ? data.seen.map(String) : [];
  }
  add(item: string): string[] {
    return locked(this.path, () => {
      const seen = this.all();
      if (!seen.includes(item)) {
        seen.push(item);
        writeJson(this.path, { seen });
      }
      return seen;
    });
  }
}

/** The routes, on the local server. `models` lists Codex's models (a test passes its own). */
export function settingsRoutes(
  app: Hono<any>,
  options: { settings?: TeacherSettings; seen?: Seen; models?: () => Promise<unknown[]>; changed?: () => void } = {},
) {
  const settings = options.settings ?? new TeacherSettings();
  const seen = options.seen ?? new Seen(join(dirname(settings.path), 'seen.json'));
  const models = options.models ?? (() => listModels());
  app.get('/api/seen', (c) => c.json({ seen: seen.all() }));
  app.post('/api/seen', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { id?: unknown };
    if (typeof body.id !== 'string' || !body.id) return c.json({ error: { code: 'invalid_request', message: 'id must be a string' } }, 400);
    return c.json({ seen: seen.add(body.id) });
  });
  app.get('/api/settings', (c) => c.json(settings.public()));
  app.put('/api/settings', async (c) => {
    const result = settings.save((await c.req.json().catch(() => ({}))) as Record<string, unknown>);
    options.changed?.();
    return c.json(result);
  });
  app.get('/api/models', async (c) => {
    try {
      return c.json({ models: await models() });
    } catch (error) {
      return c.json({ error: String((error as Error).message ?? error) }, 502);
    }
  });
}
