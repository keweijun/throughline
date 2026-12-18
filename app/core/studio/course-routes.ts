// Course routes of lane B's area: chapter builds and skipping a chapter, hand-offs to Studio, and course changes the
// teacher suggested (throughline/server/app.py). They answer {result, seq} like the page's other actions, and the
// changed rows reach the page through the live copy.
//
//   POST /api/courses/:c/chapters/:id/build        ask for an outlined chapter to be built in the background
//   POST /api/courses/:c/chapters/:id/skip         move on to the next chapter ({request_id})
//   POST /api/courses/:c/handoffs                  record a hand-off just sent to Studio
//   PUT  /api/courses/:c/course-changes/:id        the learner opened a suggestion in Studio or dismissed it

import type { Context, Hono } from 'hono';
import type { Doc } from '../db/record';
import type { Course } from '../course/course';
import { OperationError } from '../course/records';
import { executeOn } from '../ops/registry';
import type { Teacher } from '../teach/teacher';
import type { ChapterBuilds } from './builds';

type Open = { course: Course; teacher: Teacher; builds?: ChapterBuilds };

export function courseRoutes<E extends { Variables: { open: Open } }>(app: Hono<E>, act: (c: Context<E>, run: (open: Open, body: Doc) => unknown) => Promise<Response>): void {
  app.post('/api/courses/:course/chapters/:id/build', (c) =>
    act(c, ({ builds }) => {
      if (!builds) throw new OperationError('not_buildable', 'Chapter builds are not running here');
      return builds.request(c.req.param('id')!);
    }),
  );

  // Move on to the next chapter, like Next section from its last section; nothing is marked (ADR 0006).
  app.post('/api/courses/:course/chapters/:id/skip', (c) =>
    act(c, ({ course, teacher }, body) => {
      const chapterId = c.req.param('id')!;
      const { next } = course.read((r, plan) => {
        const position = r.setting<Doc>('position') ?? {};
        const chapter = plan.chapters.find((x) => x.id === chapterId);
        const current = (position.concept_id as string | undefined) ?? plan.route[0];
        if (!chapter || !(chapter.concept_ids as string[]).includes(current)) throw new OperationError('stale_position', 'Skip the chapter you are studying; refresh the page');
        const end = plan.route.indexOf((chapter.concept_ids as string[]).at(-1)!);
        if (end + 1 >= plan.route.length) throw new OperationError('no_next_chapter', 'No later chapter is built yet');
        return { next: plan.route[end + 1] };
      });
      return teacher.enterSection(next, String(body.request_id ?? crypto.randomUUID()));
    }),
  );

  app.post('/api/courses/:course/handoffs', (c) => act(c, ({ course }, body) => executeOn(course, { ...body, op: 'handoff.save' })));

  app.put('/api/courses/:course/course-changes/:id', (c) =>
    act(c, ({ course }, body) => executeOn(course, { op: 'course_change.resolve', id: c.req.param('id'), status: body.status })),
  );
}
