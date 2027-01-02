// The learner's actions in a course beyond a lesson (throughline/server/app.py): side questions, annotations, memory,
// practice, drills, review, preferences, sheets, moving on, regenerating a turn and retrying preparation. Each route is
// the Python app's under /api/courses/:course and runs the matching feature of the turn engine (core/teach/learning.ts)
// or operation. Chapter builds and skipping, hand-offs and course changes are lane B's (core/studio/course-routes.ts).

import type { Context, Hono } from 'hono';
import type { Doc } from '../db/record';
import type { Course } from '../course/course';
import { OperationError, type Records } from '../course/records';
import type { Teacher } from '../teach/teacher';
import { executeOn } from '../ops/registry';
import { readGraph, taughtInSteps } from '../ops/concept-graph';

type Open = { course: Course; teacher: Teacher };

const id = (value: unknown) => (typeof value === 'string' && value ? value : crypto.randomUUID());

export function learningRoutes<E extends { Variables: { open: Open } }>(app: Hono<E>, act: (c: Context<E>, run: (open: Open, body: Doc) => unknown) => Promise<Response>): void {
  const base = '/api/courses/:course';
  const param = (c: Context<E>, name: string) => c.req.param(name) as string;

  app.post(`${base}/turns/:id/resume`, (c) => act(c, ({ teacher }, body) => teacher.resume(param(c, 'id'), id(body.request_id))));
  app.put(`${base}/preferences`, (c) => act(c, ({ teacher }, body) => teacher.learning.setPreferences(body)));

  // Side questions
  app.post(`${base}/questions`, (c) => act(c, ({ teacher }, body) => teacher.learning.ask(body)));
  app.post(`${base}/questions/:id/replies`, (c) => act(c, ({ teacher }, body) => teacher.learning.reply(param(c, 'id'), body)));
  app.post(`${base}/questions/:id/choice`, (c) => act(c, ({ teacher }, body) => teacher.learning.choose(param(c, 'id'), body.choice)));
  app.post(`${base}/questions/:id/return`, (c) => act(c, ({ teacher }) => teacher.learning.returnToMainline(param(c, 'id'))));

  // Annotations: creating never edits a note with a known id.
  app.get(`${base}/annotations`, async (c) => c.json(await executeOn(c.get('open').course, { op: 'annotations.list' })));
  app.post(`${base}/annotations`, (c) =>
    act(c, async ({ course }, body) => {
      const annotationId = id(body.id);
      const known = (await executeOn(course, { op: 'annotations.list' })) as { annotations: Doc[] };
      if (known.annotations.some((a) => a.id === annotationId)) throw new OperationError('annotation_exists', annotationId);
      return executeOn(course, { op: 'annotations.save', ...body, id: annotationId });
    }),
  );
  app.put(`${base}/annotations/:id`, (c) => act(c, ({ course }, body) => executeOn(course, { op: 'annotations.save', id: param(c, 'id'), ...body })));
  app.delete(`${base}/annotations/:id`, (c) => act(c, ({ course }) => executeOn(course, { op: 'annotations.delete', id: param(c, 'id') })));

  // Memory
  app.post(`${base}/memory`, (c) => act(c, ({ teacher }, body) => ({ request: teacher.learning.askMemory(id(body.id), body.text, body.concept_id as string) })));
  app.put(`${base}/memory/:id`, (c) => act(c, ({ course }, body) => executeOn(course, { op: 'memory.save', id: param(c, 'id'), text: body.text })));
  app.post(`${base}/memory/:id/confirm`, (c) => act(c, ({ course }) => executeOn(course, { op: 'memory.confirm', id: param(c, 'id') })));
  app.delete(`${base}/memory/:id`, (c) => act(c, ({ course }) => executeOn(course, { op: 'memory.delete', id: param(c, 'id') })));

  // Practice
  app.post(`${base}/practice/generate`, (c) => act(c, ({ teacher }, body) => teacher.learning.generate(body.concept_id as string)));
  app.post(`${base}/practice/replace`, (c) => act(c, ({ teacher }, body) => teacher.learning.replace(body.concept_id as string, body.note)));
  app.post(`${base}/practice/tasks/:id/:action`, (c) =>
    act(c, ({ teacher }, body) =>
      teacher.learning.act(param(c, 'id'), param(c, 'action'), {
        answer: body.answer,
        question: body.question,
        reason: body.reason,
        images: body.images as unknown[] | undefined,
        note: body.note,
      }),
    ),
  );
  app.post(`${base}/practice/jobs/:id/stop`, (c) => act(c, ({ teacher }) => teacher.learning.stopPractice(param(c, 'id'))));

  // Drills, review, sheets
  app.get(`${base}/review`, async (c) => {
    const { course, teacher } = c.get('open');
    // Practice.state: jobs completed just before a crash are recorded first.
    const practice = teacher.learning.practiceState() as { tasks: Doc[]; jobs: Doc[] };
    const listed = ((await executeOn(course, { op: 'review.sets' })) as { sets: Doc[] }).sets;
    const hidden = new Set(listed.filter((s) => s.prepared).map((s) => s.id as string));
    const offers = (await executeOn(course, { op: 'review.warm_ups', now: Date.now() / 1000 })) as {
      reviewable: number;
      sections: string[];
      warm_ups: Record<string, string[]>;
    };
    return c.json({
      sets: listed.filter((s) => !hidden.has(s.id as string)),
      tasks: practice.tasks.filter((t) => t.origin === 'review' && !hidden.has(t.set_id as string)),
      jobs: practice.jobs.filter((j) => j.purpose === 'review' && !hidden.has(j.set_id as string)),
      reviewable: offers.reviewable,
      sections: offers.sections,
      warm_ups: offers.warm_ups,
    });
  });
  app.get(`${base}/mistakes`, async (c) => c.json(await executeOn(c.get('open').course, { op: 'mistakes.list' })));
  app.get(`${base}/drills`, async (c) => c.json(await executeOn(c.get('open').course, { op: 'drill.list' })));
  app.get(`${base}/sheets`, async (c) => c.json(await executeOn(c.get('open').course, { op: 'sheet.list' })));
  app.get(`${base}/concept-graph`, (c) => c.json(c.get('open').course.read((records: Records) => ({ graph: readGraph({ records }), taught: [...taughtInSteps({ records })] }))));
  app.post(`${base}/drills`, (c) =>
    act(c, ({ teacher }, body) => {
      const request: Doc = Object.fromEntries(Object.entries(body).filter(([, v]) => v !== null && v !== undefined));
      if (body.scope && typeof body.scope === 'object') request.scope = Object.fromEntries(Object.entries(body.scope as Doc).filter(([, v]) => Array.isArray(v) ? v.length : v));
      return teacher.learning.startDrill(request);
    }),
  );
  app.post(`${base}/drills/:id/messages`, (c) => act(c, ({ teacher }, body) => teacher.learning.sendDrill(param(c, 'id'), body.message, body.turn_id as string | undefined)));
  app.post(`${base}/review/tasks/:id/answer`, (c) => act(c, ({ teacher }, body) => teacher.learning.answerReview(param(c, 'id'), body.choice)));
  app.post(`${base}/review/warm-ups/:id/dismiss`, (c) => act(c, ({ teacher }) => teacher.learning.dismissWarmUp(param(c, 'id'))));
  app.delete(`${base}/sheets/:id`, (c) => act(c, ({ course }) => executeOn(course, { op: 'sheet.delete', id: param(c, 'id') })));

  // Moving on and preparation
  app.post(`${base}/sections/next`, (c) => act(c, ({ teacher }, body) => teacher.learning.nextSection(body.concept_id as string, id(body.request_id))));
  app.post(`${base}/preparation/retry`, (c) => act(c, ({ teacher }) => teacher.learning.retryPreparation()));
}
