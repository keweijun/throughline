// The rules for an exercise's parts, attempts and outcome (throughline/practice.py part_count and part_statuses,
// throughline/review.py outcome), shared by the practice operations and the converter's mapping, which stores them as
// the live columns the page lists exercises by: part_count, part_statuses, attempt_count and outcome. Compared with
// Python's on every fixture course (tests/practice.test.ts).

import type { Doc } from '../db/record';

const isDoc = (v: unknown): v is Doc => typeof v === 'object' && v !== null && !Array.isArray(v);
/** Python truthiness of a JSON value. */
const truthy = (v: unknown) => (Array.isArray(v) ? v.length > 0 : isDoc(v) ? Object.keys(v).length > 0 : !!v);

/** practice.part_count: a task without a parts list, such as one from before parts, is a single part. */
export function partCount(task: Doc): number {
  return truthy(task.parts) ? (task.parts as unknown[]).length : 1;
}

/** The task's assessments, oldest first (review._assessments). */
export function assessments(task: Doc): Doc[] {
  return (Array.isArray(task.history) ? task.history : []).filter((h): h is Doc => isDoc(h) && h.action === 'assess');
}

/** practice.part_statuses: each part's status after the latest assessment. */
export function partStatuses(task: Doc): string[] {
  const count = partCount(task);
  const last = assessments(task).at(-1);
  const parts = last && truthy(last.parts) ? (last.parts as string[]) : [];
  if (last && parts.length === count) return [...parts];
  if (last && count === 1) return [last.outcome === 'passed' ? 'correct' : 'not_yet'];
  return Array(count).fill('not_attempted');
}

const MISSES = ['partly_correct', 'not_yet'];

/** review.outcome: how a question went, right, missed, partly (some parts still open) or unanswered. */
export function outcome(task: Doc): string {
  if (truthy(task.answer)) return (task.answer as Doc).correct ? 'right' : 'missed';
  const last = assessments(task).at(-1);
  if (!last) return 'unanswered';
  if (last.outcome === 'passed') return 'right';
  const parts = truthy(last.parts) ? (last.parts as unknown[]) : ['not_yet'];
  return parts.some((p) => MISSES.includes(p as string)) ? 'missed' : 'partly';
}

/** The live columns derived from a practice task. A malformed old record (history not a list, parts not a list) still
 * gets columns: what Python's functions would make of it, or the neutral value where Python would raise. */
export function exerciseColumns(task: Doc): { part_count: number; part_statuses: string; attempt_count: number; outcome: string } {
  let statuses: string[];
  let result: string;
  let count: number;
  try {
    count = partCount(task);
    statuses = partStatuses(task);
    result = outcome(task);
  } catch {
    count = 1;
    statuses = ['not_attempted'];
    result = 'unanswered';
  }
  return { part_count: count, part_statuses: JSON.stringify(statuses), attempt_count: assessments(task).length, outcome: result };
}
