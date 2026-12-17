// Per-user JSON files (teacher settings, dismissed tips, Studio's record, the library's own settings), which more than
// one Throughline process may change at once: two versions side by side, or a host beside a command
// (throughline/userfiles.py).
//
// Each change reads the file, changes it and writes it back atomically while holding a lock on `<file>.lock` beside it,
// so a writer never replaces the file with a copy read before another writer's change. Every write keeps the keys this
// version does not know (docs/stability.md, "Per-user files"). The Python app uses flock on the same lock file, so the
// two interoperate.

import { readFileSync, renameSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { lock } from '../core/platform/lock';

const held = new Map<string, { depth: number; release: () => void }>();

/** Runs `body` holding the cross-process lock for the per-user file at `path`. Reentrant within this process. Never
 * hold it across slow work. */
export function locked<T>(path: string, body: () => T): T {
  const lockPath = `${path}.lock`;
  let entry = held.get(lockPath);
  if (!entry) {
    const taken = lock(lockPath);
    entry = { depth: 0, release: () => taken.release() };
    held.set(lockPath, entry);
  }
  entry.depth++;
  try {
    return body();
  } finally {
    entry.depth--;
    if (entry.depth === 0) {
      held.delete(lockPath);
      entry.release();
    }
  }
}

/** The JSON object in the file, or null when it is missing or unreadable. */
export function readJson(path: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(readFileSync(path, 'utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Writes a per-user JSON file atomically, merged onto what is there, so keys this version does not know are kept.
 * Returns the written object. A caller that read the file to build `data` holds `locked(path)` around both. */
export function writeJson(path: string, data: Record<string, unknown>): Record<string, unknown> {
  return locked(path, () => {
    const merged = { ...(readJson(path) ?? {}), ...data };
    mkdirSync(dirname(path), { recursive: true });
    const temporary = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    // Python's json.dumps(indent=2) spacing, so the file reads the same whichever version wrote it last.
    writeFileSync(temporary, JSON.stringify(merged, null, 2));
    renameSync(temporary, path);
    return merged;
  });
}
