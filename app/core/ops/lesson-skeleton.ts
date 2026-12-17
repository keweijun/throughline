// Operations the skeleton already ported for a stepped lesson (core/course/operations.ts), registered under their
// Python names so `throughline --workspace` and the browser fixtures reach them. Their modules (teaching, streaming,
// lessons) are lane A's: lane A moves these into core/ops/<module>.ts as it ports the rest of each module, and drops
// them from here.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import * as ops from '../course/operations';
import type { Operations } from './registry';

const requireText = ops.requireText;

function turnOrFail(r: Records, id: string): Doc {
  const turn = r.turnWithSnapshots(id);
  if (!turn) throw new OperationError('unknown_turn', id);
  return turn;
}

export const OPERATIONS: Operations = {
  'session.resume': { read: true, run: ({ records, plan }, q) => ops.sessionResume(records, plan, (q.recent_limit as number | undefined) ?? 8) },
  'curriculum.context': { read: true, run: ({ records, plan }, q) => ops.context(records, plan, q.concept_id as string | undefined) },
  'interaction.record': { run: ({ records, plan }, q) => ({ interaction: ops.recordInteraction(records, plan, q) }) },
  'mainline.enter': { run: ({ records, plan }, q) => ops.mainlineEnter(records, plan, q) },
  'deferred.list': { read: true, run: ({ records }) => ({ items: ops.deferredList(records) }) },
  'stream.start': { run: ({ records, plan }, q) => ops.streamStart(records, plan, q) },
  'stream.read': { read: true, run: ({ records }, q) => ({ turn: turnOrFail(records, requireText(q, 'id')) }) },
  'stream.event': { run: ({ records, plan }, q) => ops.streamEvents(records, plan, requireText(q, 'id'), q.attempt as number, [q]) },
  'stream.events': {
    run: ({ records, plan }, q) => {
      if (!Array.isArray(q.events) || !q.events.every((e: unknown) => typeof e === 'object' && e !== null && !Array.isArray(e)))
        throw new OperationError('invalid_request', 'events must be an array of event objects');
      return ops.streamEvents(records, plan, requireText(q, 'id'), q.attempt as number, q.events as Doc[]);
    },
  },
  'stream.pause': { run: ({ records }, q) => ({ turn: ops.streamPause(records, requireText(q, 'id')) }) },
  'stream.recover': { run: ({ records }) => ({ recovered: ops.streamRecover(records) }) },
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
