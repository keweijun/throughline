// Sizes of the documents the learning views read (side questions, exercises and jobs, key points, review, drills,
// sheets, mistakes), as JSON, on a converted course: what a body endpoint would send when a view opens.
//   bun scripts/learning-sizes.ts <course.sqlite3>
import { Db } from '../core/platform/db';
import { Records } from '../core/course/records';
import { readModel } from '../core/course/operations';
import { runOp } from '../core/ops/registry';
import '../core/ops/modules';
import { dirname } from 'node:path';

const file = process.argv[2];
const db = new Db(file);
const r = new Records(db);
const plan = readModel(r);
const op = (request: Record<string, unknown>) => db.read(() => runOp(r, plan, dirname(file), request));
const size = (v: unknown) => JSON.stringify(v).length;
const out: Record<string, unknown> = {};
const branches = (op({ op: 'branch.list' }) as { branches: unknown[] }).branches;
out.branches = [branches.length, size(branches)];
const practice = op({ op: 'practice.list' }) as { tasks: unknown[]; jobs: unknown[] };
out.tasks = [practice.tasks.length, size(practice.tasks)];
out.jobs = [practice.jobs.length, size(practice.jobs)];
for (const name of ['key_points.view', 'drill.list', 'sheet.list', 'mistakes.list', 'review.sets', 'annotations.list', 'memory.view']) out[name] = size(op({ op: name }));
console.log(JSON.stringify(out, null, 1));
db.close();
