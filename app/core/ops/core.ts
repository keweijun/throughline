// The `core` operations (throughline/core.py): course.init, course.status, course.rename, course.profile.save and
// position.save. Results keep the Python app's fields and key order; position.save's replay by request_id is the entry
// point's (core/ops/registry.ts).

import { extname } from 'node:path';
import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import type { OpContext, Operations } from './registry';

const DEPTHS = ['overview', 'standard', 'rigorous'];
const LEVELS = ['none', 'some', 'solid'];

const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown) => (v === undefined || v === null ? '' : String(v)).trim();

/** readings.annotate: registered sources with how much of their current PDF revision is read. */
export function annotateSources(r: Records, sources: Doc[]): Doc[] {
  for (const source of sources) {
    if (!source.revision) continue;
    const revision = r.db.get<{ path: string; pages: number; pages_read: number; problem_pages: number }>(
      'SELECT path, pages, pages_read, problem_pages FROM source_revisions WHERE source_id = ? AND revision = ?',
      source.id as string,
      source.revision as string,
    );
    if (!revision || extname(revision.path).toLowerCase() !== '.pdf') continue;
    source.pages = revision.pages;
    source.pages_read = revision.pages_read;
    source.problem_pages = revision.problem_pages;
    if (revision.pages && revision.pages_read === revision.pages) source.verification = 'verified';
  }
  return sources;
}

export function courseStatus(r: Records): Doc {
  const shared: Doc = {};
  for (const key of ['imported', 'built_for']) {
    const value = r.setting(key);
    if (value) shared[key] = value;
  }
  const cover = r.setting('cover');
  if (cover) shared.cover = cover;
  return {
    course: r.setting('metadata'),
    position: r.setting('position'),
    sources: annotateSources(r, r.list<Doc>('sources')),
    profile: r.setting('profile'),
    ...shared,
  };
}

function initialize({ records: r }: OpContext, request: Doc): Doc {
  if (!r.setting('metadata')) {
    const title = request.title;
    if (typeof title !== 'string' || !title.trim()) throw new OperationError('invalid_request', 'title must be a nonempty string');
    r.putSetting('metadata', { id: crypto.randomUUID(), title });
  }
  return courseStatus(r);
}

function rename({ records: r }: OpContext, request: Doc): Doc {
  const title = request.title;
  if (typeof title !== 'string' || !title.trim()) throw new OperationError('invalid_request', 'title must be a nonempty string');
  if ([...title.trim()].length > 200) throw new OperationError('invalid_request', 'title must be at most 200 characters');
  const metadata = { ...(r.setting<Doc>('metadata') ?? {}), title: title.trim() };
  r.putSetting('metadata', metadata);
  return { course: metadata };
}

function saveProfile({ records: r }: OpContext, request: Doc): Doc {
  const profile = request.profile;
  if (!isDoc(profile) || !str(profile.goal)) throw new OperationError('invalid_profile', 'profile must be an object with a nonempty goal');
  if (!DEPTHS.includes(profile.depth as string)) throw new OperationError('invalid_profile', 'depth must be overview, standard or rigorous');
  const prerequisites = profile.prerequisites ?? [];
  if (!Array.isArray(prerequisites) || prerequisites.some((p) => !isDoc(p) || !str(p.topic) || !LEVELS.includes(p.level as string)))
    throw new OperationError('invalid_profile', 'each prerequisite needs a topic and a level of none, some or solid');
  const clean: Doc = {
    goal: str(profile.goal),
    depth: profile.depth,
    prerequisites: (prerequisites as Doc[]).map((p) => ({ topic: str(p.topic), level: p.level, ...(str(p.check) ? { check: str(p.check) } : {}) })),
  };
  for (const field of ['focus', 'notes']) if (str(profile[field])) clean[field] = str(profile[field]);
  r.putSetting('profile', clean);
  return { profile: clean };
}

function savePosition({ records: r }: OpContext, request: Doc): Doc {
  const position = request.position;
  if (!isDoc(position)) throw new OperationError('invalid_request', 'position must be an object');
  r.putSetting('position', position);
  return { position };
}

export const OPERATIONS: Operations = {
  'course.init': { run: initialize },
  'course.status': { run: ({ records }) => courseStatus(records), read: true },
  'course.rename': { run: rename },
  'course.profile.save': { run: saveProfile },
  'position.save': { run: savePosition },
};
