// Running operations in tests: on a converted course through the port, and the same requests through the Python app on
// an old-format copy, to compare their results.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { convert, needsConversion } from '../core/convert/convert';
import { Course } from '../core/course/course';
import { OperationError } from '../core/course/records';
import { executeOn } from '../core/ops/registry';
import '../core/ops/modules';
import { REPO, tempDir } from './fixtures';

export const PYTHON = join(REPO, '.venv/bin/python');
export const hasPython = existsSync(PYTHON);

export type Outcome = { ok: unknown } | { error: string; message?: string };

/** Runs requests through the port on `folder` (converted first if needed), each as its own operation. */
export async function runPort(folder: string, requests: Record<string, unknown>[]): Promise<Outcome[]> {
  if (needsConversion(join(folder, 'course.sqlite3'))) convert(folder);
  const course = new Course('test', folder);
  const out: Outcome[] = [];
  try {
    for (const request of requests) {
      try {
        out.push({ ok: JSON.parse(JSON.stringify(await executeOn(course, request))) });
      } catch (error) {
        if (!(error instanceof OperationError)) throw error;
        out.push({ error: error.code, message: error.message });
      }
    }
  } finally {
    course.close();
  }
  return out;
}

/** Runs requests through the Python app on `folder` (an old-format course; it is changed). */
export function runPython(folder: string, requests: Record<string, unknown>[]): Outcome[] {
  const file = join(tempDir(), 'requests.json');
  writeFileSync(file, JSON.stringify(requests));
  const run = spawnSync(PYTHON, [join(REPO, 'app/scripts/python-ops.py'), folder, file], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout);
}

/** A copy of an old-format course folder. */
export function copyCourse(folder: string): string {
  const copy = join(tempDir(), 'course');
  cpSync(folder, copy, { recursive: true });
  return copy;
}

/** Runs the same requests through the Python app and the port at the same path (so ids derived from paths agree),
 * starting each from the old-format course in `pristine`. Returns [python, port]. */
export async function bothAt(pristine: string, requests: (folder: string) => Record<string, unknown>[]): Promise<[Outcome[], Outcome[], string]> {
  const folder = join(tempDir(), 'course');
  cpSync(pristine, folder, { recursive: true });
  const python = runPython(folder, requests(folder));
  rmSync(folder, { recursive: true, force: true });
  cpSync(pristine, folder, { recursive: true });
  const port = await runPort(folder, requests(folder));
  return [python, port, folder];
}
