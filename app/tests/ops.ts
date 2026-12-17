// Running operations in tests: on a converted course through the port, and the same requests through the Python app on
// an old-format copy, to compare their results.
import { expect } from 'bun:test';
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

/** A batch of requests, or a change to the course folder between batches (a source file edited, say). */
export type Step = Record<string, unknown>[] | ((folder: string) => void);

/** Like `bothAt`, in steps: each batch runs as its own call to either app, and functions run between them, so a test can
 * change files halfway. Returns every batch's outcomes, flattened, as [python, port]. */
export async function bothSteps(pristine: string, steps: (folder: string) => Step[]): Promise<[Outcome[], Outcome[], string]> {
  const folder = join(tempDir(), 'course');
  const run = async (each: (requests: Record<string, unknown>[]) => Promise<Outcome[]> | Outcome[]) => {
    rmSync(folder, { recursive: true, force: true });
    cpSync(pristine, folder, { recursive: true });
    const out: Outcome[] = [];
    for (const step of steps(folder)) {
      if (typeof step === 'function') step(folder);
      else out.push(...(await each(step)));
    }
    return out;
  };
  const python = await run((requests) => runPython(folder, requests));
  const port = await run((requests) => runPort(folder, requests));
  return [python, port, folder];
}

/** The fixture course's one source (inputs/notes.md) and its revision, and a reference to one of its lines. */
export const S = 'src-346f29b1daedff63a34f40bb';
export const R = '363a18ff401bcf835bdf439f1d8372e9245ab8e8fcbec5a2f941d2a8789e7645';
export const ref = (unit: string, source = S, revision = R) => ({ source_id: source, revision, unit_id: unit });

/** Times differ between the two runs. */
export function normalise(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value).replace(/"(created_at|updated_at|requested_at|started_at|finished_at|read_at|at)":[0-9.e+-]+/g, '"$1":0'));
}

/** Runs `bothSteps` and expects every outcome of the port to equal the Python app's, times normalised. */
export async function compare(pristine: string, steps: (folder: string) => Step[]): Promise<Outcome[]> {
  const [expected, actual] = await bothSteps(pristine, steps);
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect([i, normalise(actual[i])]).toEqual([i, normalise(expected[i])]);
  return actual;
}
