// Operations the skeleton already ported for a stepped lesson (core/course/operations.ts), registered under their
// Python names so `throughline --workspace` and the browser fixtures reach them. Their modules (teaching, streaming,
// lessons) are lane A's: lane A moves these into core/ops/<module>.ts as it ports the rest of each module.

import type { Doc } from '../db/record';
import { OperationError, type Records } from '../course/records';
import * as ops from '../course/operations';
import { register } from './registry';

const requireText = ops.requireText;

register(
  {
    'session.resume': (r, plan, q) => ops.sessionResume(r, plan, (q.recent_limit as number | undefined) ?? 8),
    'curriculum.context': (r, plan, q) => ops.context(r, plan, q.concept_id as string | undefined),
    'interaction.record': (r, plan, q) => ({ interaction: ops.recordInteraction(r, plan, q) }),
    'mainline.enter': (r, plan, q) => ops.mainlineEnter(r, plan, q),
    'deferred.list': (r) => ({ items: ops.deferredList(r) }),
    'stream.start': (r, plan, q) => ops.streamStart(r, plan, q),
    'stream.read': (r, _plan, q) => ({ turn: turnOrFail(r, requireText(q, 'id')) }),
    'stream.event': (r, plan, q) => ops.streamEvents(r, plan, requireText(q, 'id'), q.attempt as number, [q]),
    'stream.events': (r, plan, q) => {
      if (!Array.isArray(q.events) || !q.events.every((e) => typeof e === 'object' && e !== null && !Array.isArray(e)))
        throw new OperationError('invalid_request', 'events must be an array of event objects');
      return ops.streamEvents(r, plan, requireText(q, 'id'), q.attempt as number, q.events as Doc[]);
    },
    'stream.pause': (r, _plan, q) => ({ turn: ops.streamPause(r, requireText(q, 'id')) }),
    'stream.recover': (r) => ({ recovered: ops.streamRecover(r) }),
    'lesson.begin': (r, plan, q) => ops.lessonBegin(r, plan, q),
    'lesson.step': (r, plan, q) => ops.lessonStep(r, plan, q),
    'lesson.prepare': (r, _plan, q) => ops.lessonPrepare(r, requireText(q, 'id'), (q.turn_id as string | null | undefined) ?? null),
    'lesson.reply': (r, _plan, q) => ops.lessonReply(r, q),
    'lesson.answer': (r, plan, q) => ops.lessonAnswer(r, plan, q),
    'lesson.read': (r, _plan, q) => {
      const lesson = r.lesson(requireText(q, 'id'));
      if (!lesson) throw new OperationError('unknown_lesson', q.id as string);
      return { lesson };
    },
    'lesson.list': (r, _plan, q) => ({ lessons: r.lessons(q.concept_id ? (q.concept_id as string) : undefined) }),
  },
  ['session.resume', 'curriculum.context', 'deferred.list', 'stream.read', 'lesson.read', 'lesson.list'],
);

function turnOrFail(r: Records, id: string): Doc {
  const turn = r.turnWithSnapshots(id);
  if (!turn) throw new OperationError('unknown_turn', id);
  return turn;
}
