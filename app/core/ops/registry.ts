// The operations Codex and scripts call through `throughline --workspace <course>` (throughline/api.py). Each area
// registers its operations here from its own module (core/ops/<area>.ts) with one line in core/ops/index.ts; this file
// only runs them.
//
// An operation is `(records, plan, request) => result`, run in one transaction like the Python app's: a read in a read
// transaction, anything else in BEGIN IMMEDIATE, so a write from the open course's server and one from Codex's command
// never interleave. The live copy needs nothing from here: the triggers record every row a write changes, and a server
// with the course open notices the commit through PRAGMA data_version.
//
// What the Python app did before every write is kept: a deployment's `guard` runs under the write lock (locally: a
// course being moved to the trash refuses writes with `course_moved`, local/library/moving.ts), a course without
// metadata refuses everything but course.init with `course_not_initialized`, and the checkpoint operations
// (position.save, mainline.enter) replay by `request_id`.

import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Db } from '../platform/db';
import { Records, OperationError } from '../course/records';
import { readModel, type Plan } from '../course/operations';
import { pyDumps, type Doc } from '../db/record';
import { createSchema, FORMAT } from '../db/schema';
import { convert, needsConversion } from '../convert/convert';

export type Operation = (records: Records, plan: Plan, request: Doc) => unknown;

type Entry = { run: Operation; read: boolean; stub?: boolean };

const OPERATIONS = new Map<string, Entry>();

/** Registers operations of one area. `reads` names those that only read (api.READS): they run beside a writer. */
export function register(operations: Record<string, Operation>, reads: string[] = []): void {
  for (const [name, run] of Object.entries(operations)) {
    if (OPERATIONS.has(name) && !OPERATIONS.get(name)!.stub) throw new Error(`Operation ${name} is registered twice`);
    OPERATIONS.set(name, { run, read: reads.includes(name) });
  }
}

/** Registers a narrow stand-in for an operation another area has not ported yet (core/ops/stubs.ts). A real
 * registration replaces it, whichever loads first. */
export function registerStub(operations: Record<string, Operation>, reads: string[] = []): void {
  for (const [name, run] of Object.entries(operations)) if (!OPERATIONS.has(name)) OPERATIONS.set(name, { run, read: reads.includes(name), stub: true });
}

/** Operations still answered by a stub. */
export function stubbed(): string[] {
  return [...OPERATIONS].filter(([, e]) => e.stub).map(([name]) => name).sort();
}

export function registered(): string[] {
  return [...OPERATIONS.keys()].sort();
}

export function isRegistered(name: string): boolean {
  return OPERATIONS.has(name);
}

/** Operations whose replay by request_id the entry point handles (api._write). mainline.enter keeps its own receipt. */
const CHECKPOINTS = new Set(['position.save']);

export interface ExecuteOptions {
  /** Runs under the write lock before a write; throws to refuse it. */
  guard?: (folder: string) => void;
}

/** Runs one request against the course folder `workspace`, as throughline.api.execute does. */
export function execute(workspace: string, request: unknown, options: ExecuteOptions = {}): unknown {
  if (typeof request !== 'object' || request === null || Array.isArray(request) || typeof (request as Doc).op !== 'string')
    throw new OperationError('invalid_request', 'Request must be an object with an op string');
  const op = (request as Doc).op as string;
  const entry = OPERATIONS.get(op);
  if (!entry) throw new OperationError('unknown_operation', op);
  const folder = resolve(workspace);
  const db = openCourse(folder, op === 'course.init');
  try {
    const records = new Records(db);
    const plan = () => readModel(records);
    if (entry.read) {
      return db.read(() => {
        if (!records.setting('metadata')) throw new OperationError('course_not_initialized', 'Run course.init first');
        return entry.run(records, plan(), request as Doc);
      });
    }
    return db.write(() => {
      options.guard?.(folder);
      if (!records.setting('metadata') && op !== 'course.init') throw new OperationError('course_not_initialized', 'Run course.init first');
      if (CHECKPOINTS.has(op)) {
        const requestId = (request as Doc).request_id;
        if (typeof requestId !== 'string' || !requestId.trim()) throw new OperationError('invalid_request', 'Checkpoint mutations require request_id');
        const receipt = records.record<Doc>('checkpoint_receipts', requestId);
        if (receipt) {
          if (pyDumps(receipt.request) !== pyDumps(request)) throw new OperationError('id_conflict', requestId);
          return { replayed: true, position: records.setting('position'), original_result: receipt.result };
        }
        const result = entry.run(records, plan(), request as Doc) as Doc;
        records.putRecord('checkpoint_receipts', requestId, { request, result });
        return { ...result, replayed: false };
      }
      return entry.run(records, plan(), request as Doc);
    });
  } finally {
    db.close();
  }
}

/** Opens a course's database for an operation: converting a course still in the old format first (keeping the old
 * file as a backup, ADR 0007), and creating an empty course for course.init. */
export function openCourse(folder: string, create = false): Db {
  const file = join(folder, 'course.sqlite3');
  if (!existsSync(file)) {
    if (!create) throw new OperationError('unknown_course', `No course at ${folder}; run course.init first`);
    mkdirSync(folder, { recursive: true });
  }
  if (existsSync(file) && needsConversion(file)) convertForOperation(folder);
  const db = new Db(file, { create });
  let version = Number(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version);
  if (version === 0 && create && !db.get("SELECT 1 FROM sqlite_master WHERE type = 'table'")) {
    try {
      db.write(() => createSchema(db));
    } catch (error) {
      db.close();
      throw error;
    }
    version = FORMAT;
  }
  if (version > FORMAT) {
    db.close();
    throw new OperationError('course_too_new', `This course was saved by a newer version of Throughline (format ${version}); update Throughline to open it`);
  }
  if (version < FORMAT) {
    db.close();
    throw new OperationError('course_not_initialized', 'Run course.init first');
  }
  return db;
}

function convertForOperation(folder: string): void {
  try {
    convert(folder);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'course_too_new') throw new OperationError('course_too_new', (error as Error).message);
    throw new OperationError(code ?? 'conversion_failed', `This course could not be converted: ${(error as Error).message}`);
  }
}
