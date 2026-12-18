// The operation registry and the one way an operation runs (throughline/api.py).
//
// An operation is `{ run(ctx, request), read?, pdf? }` with `ctx = { records, plan, folder }`: the course's records, its
// plan as it was when the transaction began, and the course folder (for snapshots, rendered pages and other files).
// `read` marks the operations Python listed in api.READS: they run in a read transaction, beside a writer. `pdf` makes
// the caller load PDFium first (it loads asynchronously, once), so operations stay synchronous inside their transaction.
//
// Each area's module exports its operations and is registered with one line in core/ops/modules.ts. An operation
// registered twice is an error, except over a stub (`stub()`): a narrow stand-in for an operation whose area has not
// landed, which the real registration replaces whichever loads first.
//
// Two entrances, one path (`runIn`):
//   executeOn(course, request)        the server, on a course it holds open: its writes flush the live copy at once.
//   execute(folder, request, options) the command (`throughline --workspace`) and scripts: opens the folder, converting
//                                     an old-format course first and creating one for course.init.
// `runIn` keeps what api._write did: the deployment's guard under the write lock (locally: a course being moved to the
// trash refuses writes, local/library/moving.ts), `course_not_initialized` before course.init, and replay by
// `request_id` for position.save (mainline.enter keeps its own receipt).

import { existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Course } from '../course/course';
import { Db } from '../platform/db';
import { Records, OperationError } from '../course/records';
import { readModel, type Plan } from '../course/operations';
import { pyDumps, type Doc } from '../db/record';
import { createSchema, FORMAT } from '../db/schema';
import { convert, needsConversion } from '../convert/convert';
import { loadPdfium } from '../platform/pdf';

export type OpContext = { records: Records; plan: Plan; folder: string };

export type Operation = {
  run: (ctx: OpContext, request: Doc) => unknown;
  /** In api.READS: runs in a read transaction. */
  read?: boolean;
  /** Needs PDFium loaded. */
  pdf?: boolean;
};

export type Operations = Record<string, Operation>;

type Entry = Operation & { stub?: boolean };
const OPERATIONS = new Map<string, Entry>();

/** Adds a module's operations. An operation registered twice is a mistake, unless the first was a stub. */
export function register(operations: Operations): void {
  for (const [name, op] of Object.entries(operations)) {
    if (OPERATIONS.has(name) && !OPERATIONS.get(name)!.stub) throw new Error(`Operation ${name} is registered twice`);
    OPERATIONS.set(name, op);
  }
}

/** Adds stand-ins for operations no lane has ported yet; a real registration replaces each, whichever loads first. */
export function stub(operations: Operations): void {
  for (const [name, op] of Object.entries(operations)) if (!OPERATIONS.has(name)) OPERATIONS.set(name, { ...op, stub: true });
}

export function operation(name: string): Operation | undefined {
  return OPERATIONS.get(name);
}

export function operationNames(): string[] {
  return [...OPERATIONS.keys()].sort();
}

/** Operations still answered by a stub. */
export function stubbed(): string[] {
  return [...OPERATIONS].filter(([, e]) => e.stub).map(([name]) => name).sort();
}

export interface ExecuteOptions {
  /** Runs under the write lock before a write; throws to refuse it. */
  guard?: (folder: string) => void;
}

/** Operations whose replay by request_id runIn handles (api._write). */
const CHECKPOINTS = new Set(['position.save']);

type Transactions = {
  read<T>(body: (records: Records, plan: Plan) => T): T;
  write<T>(body: (records: Records, plan: Plan) => T): T;
};

function lookup(request: unknown): { name: string; op: Operation } {
  if (typeof request !== 'object' || request === null || Array.isArray(request) || typeof (request as Doc).op !== 'string')
    throw new OperationError('invalid_request', 'Request must be an object with an op string');
  const name = (request as Doc).op as string;
  const op = OPERATIONS.get(name);
  if (!op) throw new OperationError('unknown_operation', name);
  return { name, op };
}

/** Runs one operation in its transaction: the path both entrances end in. */
function runIn(tx: Transactions, folder: string, name: string, op: Operation, request: Doc, options: ExecuteOptions): unknown {
  const run = (records: Records, plan: Plan) => op.run({ records, plan, folder }, request);
  if (op.read) {
    return tx.read((records, plan) => {
      if (!records.setting('metadata')) throw new OperationError('course_not_initialized', 'Run course.init first');
      return run(records, plan);
    });
  }
  return tx.write((records, plan) => {
    options.guard?.(folder);
    if (!records.setting('metadata') && name !== 'course.init') throw new OperationError('course_not_initialized', 'Run course.init first');
    if (!CHECKPOINTS.has(name)) return run(records, plan);
    const requestId = request.request_id;
    if (typeof requestId !== 'string' || !requestId.trim()) throw new OperationError('invalid_request', 'Checkpoint mutations require request_id');
    const receipt = records.record<Doc>('checkpoint_receipts', requestId);
    if (receipt) {
      if (pyDumps(receipt.request) !== pyDumps(request)) throw new OperationError('id_conflict', requestId);
      return { replayed: true, position: records.setting('position'), original_result: receipt.result };
    }
    const result = run(records, plan) as Doc;
    records.putRecord('checkpoint_receipts', requestId, { request, result });
    return { ...result, replayed: false };
  });
}

/** Runs a registered operation inside the caller's transaction (the turn engine, inside `course.write`), as a Python
 * feature calls `self.operation(...)` while the host holds its lock. Not for operations needing PDFium. */
export function runOp(records: Records, plan: Plan, folder: string, request: Doc): unknown {
  const { name, op } = lookup(request);
  if (op.pdf) throw new Error(`${name} needs PDFium; use executeOn`);
  return op.run({ records, plan, folder }, request);
}

/** Runs one request on a course the server holds open; its writes reach the page's live copy at once. */
export async function executeOn(course: Course, request: unknown, options: ExecuteOptions = {}): Promise<unknown> {
  const { name, op } = lookup(request);
  if (op.pdf) await loadPdfium();
  return runIn(course, course.folder, name, op, request as Doc, options);
}

/** Runs one request against the course folder `workspace`, as throughline.api.execute does. A server holding the
 * course open sees the change through PRAGMA data_version. */
export async function execute(workspace: string, request: unknown, options: ExecuteOptions = {}): Promise<unknown> {
  const { name, op } = lookup(request);
  if (op.pdf) await loadPdfium();
  const folder = resolve(workspace);
  const db = openCourse(folder, name === 'course.init');
  try {
    const records = new Records(db);
    const tx: Transactions = {
      read: (body) => db.read(() => body(records, readModel(records))),
      write: (body) => db.write(() => body(records, readModel(records))),
    };
    return runIn(tx, folder, name, op, request as Doc, options);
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
  if (existsSync(file) && needsConversion(file)) {
    try {
      convert(folder);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === 'course_too_new') throw new OperationError('course_too_new', (error as Error).message);
      throw new OperationError(code ?? 'conversion_failed', `This course could not be converted: ${(error as Error).message}`);
    }
  }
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
