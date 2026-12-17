// The operation registry: every ported operation by its stable name (`throughline/api.py` MODULES), and `execute`, which
// runs one the way api.execute does: in one write transaction (BEGIN IMMEDIATE), or a read transaction for the
// operations Python listed in READS. Each module exports OPERATIONS; add a module to MODULES below with one line.
//
// Lane D's command entry point (`throughline --workspace <course>` with a JSON request) and the server both call
// `execute`. Operations that need PDFium say so (`pdf`), and `execute` loads it first: PDFium loads asynchronously once,
// and operations stay synchronous inside their transaction.

import type { Doc } from '../db/record';
import type { Course } from '../course/course';
import type { Records } from '../course/records';
import { OperationError } from '../course/records';
import type { Plan } from '../course/operations';
import { loadPdfium } from '../platform/pdf';

/** What an operation runs against: the course's records, its plan as it was when the transaction began, and the
 * course folder (for snapshots, rendered pages and other files). */
export type OpContext = { records: Records; plan: Plan; folder: string };

export type Operation = {
  run: (ctx: OpContext, request: Doc) => unknown;
  /** In api.READS: runs in a read transaction. */
  read?: boolean;
  /** Needs PDFium loaded. */
  pdf?: boolean;
};

export type Operations = Record<string, Operation>;

const MODULES: Operations[] = [];

/** Adds a module's operations. Modules register themselves from core/ops/modules.ts. */
export function register(operations: Operations): void {
  MODULES.push(operations);
}

export function operation(name: string): Operation | undefined {
  for (const module of MODULES) if (Object.hasOwn(module, name)) return module[name];
  return undefined;
}

export function operationNames(): string[] {
  return MODULES.flatMap((m) => Object.keys(m));
}

/** Runs one operation request ({op, ...fields}) on an open course. */
export async function execute(course: Course, request: unknown): Promise<unknown> {
  if (typeof request !== 'object' || request === null || Array.isArray(request) || typeof (request as Doc).op !== 'string')
    throw new OperationError('invalid_request', 'Request must be an object with an op string');
  const name = (request as Doc).op as string;
  const op = operation(name);
  if (!op) throw new OperationError('unknown_operation', name);
  if (op.pdf) await loadPdfium();
  const run = (records: Records, plan: Plan) => op.run({ records, plan, folder: course.folder }, request as Doc);
  return op.read ? course.read(run) : course.write(run);
}
