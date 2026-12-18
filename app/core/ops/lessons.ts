// Stepped lessons (throughline/lessons.py, ADR 0009): every lessons operation. The functions are shared with the turn
// engine (core/course/operations.ts).

import { OperationError } from '../course/records';
import * as ops from '../course/operations';
import type { Operations } from './registry';

const requireText = ops.requireText;

export const OPERATIONS: Operations = {
  'lesson.begin': { run: ({ records, plan }, q) => ops.lessonBegin(records, plan, q) },
  'lesson.step': { run: ({ records, plan }, q) => ops.lessonStep(records, plan, q) },
  'lesson.prepare': { run: ({ records }, q) => ops.lessonPrepare(records, requireText(q, 'id'), (q.turn_id as string | null | undefined) ?? null) },
  'lesson.reply': { run: ({ records }, q) => ops.lessonReply(records, q) },
  'lesson.answer': { run: ({ records, plan }, q) => ops.lessonAnswer(records, plan, q) },
  'lesson.read': {
    read: true,
    run: ({ records }, q) => {
      const lesson = records.lesson(requireText(q, 'id'));
      if (!lesson) throw new OperationError('unknown_lesson', q.id as string);
      return { lesson };
    },
  },
  'lesson.list': { read: true, run: ({ records }, q) => ({ lessons: records.lessons(q.concept_id ? (q.concept_id as string) : undefined) }) },
};
