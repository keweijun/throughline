// The local answers to the core's seams: one learner, courses as folders, Codex as the model, everything offered.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { CodexRunner, settingsPath } from '../core/model/codex';
import type { ModelAccess, ModelChoice } from '../core/model/runner';
import type { CourseEntry, Courses, Identity, Offers, People, Seams } from '../core/server/seams';
import { Db } from '../core/platform/db';
import { Studio } from '../core/studio/studio';
import type { StudioAgent } from '../core/studio/agent';
import { CodexAgent } from '../core/studio/codex-agent';

const LEARNER: Identity = { id: 'learner', name: 'Learner' };

/** The one learner. The server listens on loopback only, which is what keeps others out (as today). */
export const localPeople: People = {
  async identify() {
    return LEARNER;
  },
};

/** A course key: its folder name plus a short hash of the full path, so two folders of the same name differ. */
export function courseKey(folder: string): string {
  const full = resolve(folder);
  return `${basename(full).replace(/[^\w.-]+/g, '-')}-${createHash('sha256').update(full).digest('hex').slice(0, 8)}`;
}

function titleOf(folder: string): string {
  try {
    const db = new Db(join(folder, 'course.sqlite3'), { readonly: true });
    try {
      const row = db.get<{ value: string }>("SELECT value FROM course_settings WHERE key = 'metadata'");
      return (row && (JSON.parse(row.value) as { title?: string }).title) || basename(folder);
    } finally {
      db.close();
    }
  } catch {
    return basename(folder);
  }
}

/** Courses as folders: every folder under the library holding a converted course.sqlite3, plus folders named on the
 * command line. (Listing the real library, its trash and the old formats' conversion on open is lane D's.) */
export class FolderCourses implements Courses {
  private folders: string[];
  constructor(folders: string[], library?: string) {
    this.folders = folders.map((f) => resolve(f));
    if (library && existsSync(library)) {
      for (const name of readdirSync(library)) {
        const folder = join(library, name);
        if (statSync(folder).isDirectory() && existsSync(join(folder, 'course.sqlite3'))) this.folders.push(resolve(folder));
      }
    }
  }
  async list(): Promise<CourseEntry[]> {
    return this.folders.map((folder) => ({ key: courseKey(folder), title: titleOf(folder), folder }));
  }
  async find(who: Identity, key: string): Promise<CourseEntry | null> {
    return (await this.list()).find((c) => c.key === key) ?? null;
  }
}

/** The teacher settings the Python app saves (settings.json in the per-user folder), read the same way. */
function teacherSettings(): Record<string, string> {
  try {
    const data = JSON.parse(readFileSync(settingsPath(), 'utf8'));
    return typeof data === 'object' && data ? data : {};
  } catch {
    return {};
  }
}

const DEFAULT_SMALL_MODEL = 'gpt-6.1-terra';

export function codexModels(override: { model?: string; serviceTier?: string; effort?: string } = {}): ModelAccess {
  return {
    runner(choice: ModelChoice) {
      const saved = teacherSettings();
      const model = override.model ?? (saved.model || undefined);
      const effort = override.effort ?? (saved.effort || 'medium');
      if (choice.small) {
        const small = saved.small_model === 'teacher' ? model : saved.small_model || DEFAULT_SMALL_MODEL;
        return new CodexRunner({ model: small, effort: saved.small_effort || effort });
      }
      return new CodexRunner({ model, effort: choice.fast ? 'low' : effort, serviceTier: override.serviceTier ?? (saved.service_tier || undefined) });
    },
  };
}

export const localOffers: Offers = {
  async offer() {
    return { library: true, learn: true };
  },
};

/** Studio for the one learner: one agent session (Codex's App Server unless `agent` replaces it) over the library,
 * recording its chats in studio.json beside the teacher settings (server/studio.py `config_path`). */
export function localStudio(library: string | null, agent: StudioAgent = new CodexAgent(), configPath = join(dirname(settingsPath()), 'studio.json')): Studio {
  return new Studio(agent, {
    library: library ? resolve(library) : null,
    configPath,
    windows: process.platform === 'win32',
    teacher() {
      const saved = teacherSettings();
      const small = saved.small_model === 'teacher' ? saved.model || null : saved.small_model || DEFAULT_SMALL_MODEL;
      return { model: saved.model || '', effort: saved.effort || 'medium', service_tier: saved.service_tier || '', small_model: small };
    },
    routed(name) {
      const db = new Db(join(library!, name, 'course.sqlite3'), { readonly: true });
      try {
        return !!db.get('SELECT 1 FROM sections WHERE route_position IS NOT NULL LIMIT 1');
      } finally {
        db.close();
      }
    },
  });
}

export function localSeams(courses: Courses, models: ModelAccess = codexModels(), studio: Studio | null = null): Seams {
  return { people: localPeople, courses, models: () => models, studio: () => studio, offers: localOffers };
}
