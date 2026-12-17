// The local answers to the core's seams: one learner, courses as folders, Codex as the model, everything offered.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { CodexRunner, settingsPath } from '../core/model/codex';
import type { ModelAccess, ModelChoice } from '../core/model/runner';
import type { CourseEntry, Courses, Identity, Offers, People, Seams } from '../core/server/seams';
import { Db } from '../core/platform/db';
import { TeacherSettings, smallModel, type Teacher } from './settings';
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

/** Runners from the learner's teacher settings (local/settings.ts), read again for every turn, as
 * TeacherSettings.runner does: the small model for background work at its own effort; Review's fast teacher at low
 * effort unless the small effort is set; the service tier for teacher turns only. */
export function codexModels(override: { model?: string; serviceTier?: string; effort?: string } = {}, settings?: TeacherSettings): ModelAccess {
  const source = settings ?? new TeacherSettings(undefined, { model: override.model, service_tier: override.serviceTier, effort: override.effort });
  return {
    runner(choice: ModelChoice) {
      const current = source.current();
      const model = choice.small ? smallModel(current) : current.model;
      const effort = (choice.small && current.small_effort) || (choice.fast ? 'low' : current.effort);
      const tier = choice.small ? undefined : current.service_tier || undefined;
      return new CodexRunner({ model: model || undefined, effort, serviceTier: tier });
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
      let saved: Teacher;
      try {
        saved = new TeacherSettings().current();
      } catch {
        saved = { model: '', small_model: '', effort: 'medium', small_effort: '', service_tier: '' };
      }
      return { model: saved.model, effort: saved.effort, service_tier: saved.service_tier, small_model: smallModel(saved) };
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
