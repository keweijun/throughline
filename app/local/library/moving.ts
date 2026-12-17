// Moving a course folder with nothing written to it meanwhile: deleting it to the library's trash, restoring it, or
// setup moving it from an old library location (throughline/moving.py, ADR 0022).
//
// The move holds a lock beside the course from start to end and leaves `.moving` in the course under its write lock
// before it moves: a write already running (Codex registering a source from the command line, say) finishes first, and
// every later one sees the marker, or no course at the old path, and is refused (`course_moved`, local/operations.ts).
// A move that dies halfway leaves its marker with no one holding the lock, which the next write clears (`leftover`).

import { cpSync, existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Db } from '../../core/platform/db';
import { tryLock } from '../../core/platform/lock';
import { OperationError } from '../../core/course/records';

export const MOVING = '.moving';

/** Held by the move of the course at `path` while it runs: beside the course, in the library's own folder, since
 * Windows refuses to move a folder holding an open file. */
function moveLock(path: string): string {
  return join(dirname(path), '.throughline', 'moving', `${basename(path)}.lock`);
}

function inTrash(path: string): boolean {
  const entry = dirname(path);
  return basename(dirname(entry)) === 'trash' && basename(dirname(dirname(entry))) === '.throughline';
}

/** Whether the course's `.moving` was left by a move that ended without finishing. A course in the trash keeps its
 * marker until it is restored. Called under the course's write lock. */
export function leftover(path: string): boolean {
  if (inTrash(path)) return false;
  const lockPath = moveLock(path);
  if (!existsSync(lockPath)) return true; // no move ever ran here with a lock (0.55 and earlier left none)
  let held;
  try {
    held = tryLock(lockPath);
  } catch {
    return false;
  }
  if (!held) return false; // the move is running
  held.release();
  return true;
}

/** Moves the course at `path` to `target`: refused with `course_busy` while another move runs, and `course_in_use`
 * (nothing moved) when the folder cannot be moved, which Windows says while a file in it is open. `what` names the
 * move in that message. */
export function moveCourse(path: string, target: string, what: string): void {
  let held;
  try {
    held = tryLock(moveLock(path));
  } catch (error) {
    throw new OperationError('course_in_use', `${what}: ${(error as Error).message}`);
  }
  if (!held) throw new OperationError('course_busy', `${what}: the course is already being moved`);
  try {
    mark(path, what);
    try {
      move(path, target);
    } catch (error) {
      rmSync(join(path, MOVING), { force: true });
      throw new OperationError('course_in_use', `${what}: ${(error as Error).message}`);
    }
  } finally {
    held.release();
  }
}

/** Leaves the marker under the course's write lock, so a write already running finishes first. */
function mark(path: string, what: string): void {
  let db: Db | null = null;
  try {
    db = new Db(join(path, 'course.sqlite3'));
    db.raw.run('BEGIN IMMEDIATE');
    writeFileSync(join(path, MOVING), `${process.pid}\n`);
    db.raw.run('ROLLBACK');
  } catch (error) {
    throw new OperationError('course_in_use', `${what}: ${(error as Error).message}`);
  } finally {
    db?.close();
  }
}

/** Renames the folder; between file systems, copies it and renames the original aside first, so a folder Windows will
 * not let go of stays whole where it was and the copy is removed. */
function move(path: string, target: string): void {
  try {
    renameSync(path, target);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
  }
  const tag = () => randomBytes(4).toString('hex');
  const partial = join(dirname(target), `.${basename(target)}.${tag()}.partial`);
  const aside = join(dirname(path), `.${basename(path)}.${tag()}.moved`);
  try {
    cpSync(path, partial, { recursive: true });
    renameSync(path, aside);
  } catch (error) {
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
  try {
    renameSync(partial, target);
  } catch (error) {
    renameSync(aside, path);
    rmSync(partial, { recursive: true, force: true });
    throw error;
  }
  rmSync(aside, { recursive: true, force: true });
}

/** The check every write makes under the course's write lock (api._write): the course was moved, or is being moved,
 * since the connection opened it. A marker a dead move left behind is cleared. */
export function writeGuard(folder: string): void {
  let marked = existsSync(join(folder, MOVING));
  if (marked && existsSync(join(folder, 'course.sqlite3')) && leftover(folder)) {
    rmSync(join(folder, MOVING), { force: true });
    marked = false;
  }
  if (marked || !existsSync(join(folder, 'course.sqlite3')))
    throw new OperationError('course_moved', 'This course was moved to the trash, or is being moved; restore it, or try again, to change it');
}
