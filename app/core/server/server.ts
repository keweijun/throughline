// The HTTP server: Hono on Bun.serve. Every course URL starts /api/courses/:course and names the course by the key
// the Courses seam gives it, so one server can hold many courses (and, through the seams, many accounts).
//
//   GET  /api/session[?course=key]           who is asking, what is offered (in that course), which courses exist
//   GET  /api/courses/:c/live                the first load of the live copy, with its seq
//   GET  /api/courses/:c/events?after=seq    one SSE stream: `rows` (changed rows), `delta` (streamed text), `reset`
//   GET  /api/courses/:c/sections/:id        a section's bodies: its lesson step texts, checks, plan overview
//   GET  /api/courses/:c/turns/:id           one turn's text (and unstored deltas while it streams)
//   POST /api/courses/:c/sections/:id/enter  move the position to a section
//   POST /api/courses/:c/lessons             start a lesson at the position
//   POST /api/courses/:c/lessons/:id/steps   Continue
//   POST /api/courses/:c/lessons/:id/steps/:turn/check   answer a step's check question
//   POST /api/courses/:c/turns/:id/pause
//   The reader's routes (sources, figures, search) are in sources.ts; Studio's in core/studio/routes.ts.
// Actions answer with {result, seq}: the seq of the last change the server had sent when the action finished. The page
// counts the action confirmed once its copy has reached that seq (a row changed again later is sent once, at its later
// seq, so the exact seq may never arrive).

import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import { compress } from 'hono/compress';
import { Course, type CourseEvent } from '../course/course';
import { OperationError } from '../course/records';
import { Teacher } from '../teach/teacher';
import { sectionBodies, turnBody } from './bodies';
import { sourceRoutes } from './sources';
import { studioRoutes } from '../studio/routes';
import { courseRoutes } from '../studio/course-routes';
import { learningRoutes } from './learning';
import { ChapterBuilds } from '../studio/builds';
import { StudioError } from '../studio/studio';
import '../ops/modules';
import { executeOn } from '../ops/registry';
import type { CourseEntry, Identity, Seams } from './seams';

type Open = { entry: CourseEntry; course: Course; teacher: Teacher; builds: ChapterBuilds; streams: number; used: number; backgroundStarted?: boolean };

/** An action's result without what the page reads from its copy or loads as bodies: a turn's snapshot and texts. */
function slim(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(slim);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    if (['prompt_snapshot', 'text', 'final_text', 'source_refs', 'attempts', 'metrics', 'resume_requests'].includes(k)) continue;
    out[k] = slim(v);
  }
  return out;
}
type Env = { Variables: { who: Identity; open: Open } };

export class CourseServer {
  private open = new Map<string, Open>();
  readonly app = new Hono<Env>();

  /** Whether chapter builds start by themselves (tests turn it off to drive them step by step). */
  backgroundBuilds = true;

  constructor(private seams: Seams) {
    const app = this.app;
    app.use('*', compress());
    app.onError((error, c) => {
      if (error instanceof OperationError || error instanceof StudioError)
        return c.json({ error: { code: error.code, message: error.message } }, error.code.startsWith('unknown_') ? 404 : 409);
      console.error(error);
      return c.json({ error: { code: 'internal', message: String((error as Error).message ?? error) } }, 500);
    });
    app.use('/api/*', async (c, next) => {
      const who = await seams.people.identify(c.req.raw);
      if (!who) return c.json({ error: { code: 'unauthorized', message: 'Sign in' } }, 401);
      c.set('who', who);
      await next();
    });
    app.use('/api/courses/:course/*', async (c, next) => {
      const entry = await seams.courses.find(c.get('who'), c.req.param('course')!);
      if (!entry) return c.json({ error: { code: 'unknown_course', message: 'No such course' } }, 404);
      const open = this.course(entry, c.get('who'));
      await this.startBackground(open, c.get('who'));
      c.set('open', open);
      await next();
    });

    app.get('/api/session', async (c) => {
      const who = c.get('who');
      const key = c.req.query('course');
      const entry = key ? await seams.courses.find(who, key) : null;
      if (key && !entry) return c.json({ error: { code: 'unknown_course', message: 'No such course' } }, 404);
      return c.json({ who, offer: await seams.offers.offer(who, entry), courses: (await seams.courses.list(who)).map(({ key, title }) => ({ key, title })) });
    });

    app.get('/api/courses/:course/live', (c) => c.json({ key: c.get('open').entry.key, ...c.get('open').course.live.firstLoad() }));

    app.get('/api/courses/:course/events', (c) => this.events(c));

    app.get('/api/courses/:course/sections/:id', (c) => {
      const { course } = c.get('open');
      return c.json(course.read((r, plan) => sectionBodies(r, plan, c.req.param('id'))));
    });

    app.get('/api/courses/:course/turns/:id', (c) => {
      const { course, teacher } = c.get('open');
      const body = course.read((r) => turnBody(r, c.req.param('id')));
      return c.json({ ...body, unstored: teacher.unstored(c.req.param('id')) });
    });

    const act = async (c: Context<Env>, action: (open: Open, body: Record<string, unknown>) => unknown) => {
      const open = c.get('open');
      const offer = await seams.offers.offer(c.get('who'), open.entry);
      if (!offer.learn) throw new OperationError('read_only', 'This course is read-only for you');
      const text = c.req.header('content-type')?.includes('json') ? await c.req.text() : '';
      const body: Record<string, unknown> = text.trim() ? JSON.parse(text) : {};
      const result = slim(await action(open, body));
      return c.json({ result, seq: open.course.seq });
    };

    app.post('/api/courses/:course/sections/:id/enter', (c) => act(c, ({ teacher }, body) => teacher.learning.enter(c.req.param('id')!, String(body.request_id ?? crypto.randomUUID()))));
    app.post('/api/courses/:course/lessons', (c) => act(c, ({ teacher }, body) => teacher.startLesson(body as { id?: string; prompt?: string; kind?: string })));
    app.post('/api/courses/:course/lessons/:id/steps', (c) => act(c, ({ teacher }, body) => teacher.continueLesson(c.req.param('id')!, body as { id?: string })));
    app.post('/api/courses/:course/lessons/:id/steps/:turn/check', (c) =>
      act(c, ({ teacher }, body) => teacher.answerCheck(c.req.param('id')!, c.req.param('turn')!, body.choice as number | 'unsure')),
    );
    app.post('/api/courses/:course/turns/:id/pause', (c) => act(c, ({ teacher }) => teacher.pause(c.req.param('id')!)));
    // Course preferences (the teaching language) are host.set_preferences: saved, then running preparation the new
    // language makes stale is paused (core/server/learning.ts, teacher.learning.setPreferences).

    sourceRoutes(app);
    courseRoutes(app, act);
    learningRoutes(app, act);
    studioRoutes(app as never, seams, {
      open: async (who, key) => {
        const entry = await seams.courses.find(who, key);
        if (!entry) return null;
        const open = this.course(entry, who);
        await this.startBackground(open, who);
        return open;
      },
      current: async (who) => {
        const entry = await seams.courses.current?.(who);
        if (!entry) return null;
        const open = this.course(entry, who);
        await this.startBackground(open, who);
        return open;
      },
    });
  }

  private course(entry: CourseEntry, who: Identity): Open {
    let open = this.open.get(entry.key);
    if (!open) {
      const course = new Course(entry.key, entry.folder);
      const teacher = new Teacher(course, this.seams.models(who, entry));
      // Chapter builds run in the background while the course is open (lane B: core/studio/builds.ts), once someone
      // who may learn in it has opened it: background work is held while only readers have it open, as the Python
      // host's hold was (a host with many accounts opens a learner's course for others to read).
      const builds = new ChapterBuilds(teacher);
      open = { entry, course, teacher, builds, streams: 0, used: Date.now() };
      this.open.set(entry.key, open);
    }
    open.used = Date.now();
    return open;
  }

  /** Starts a course's background work the first time someone who may learn in it uses it. */
  private async startBackground(open: Open, who: Identity): Promise<void> {
    if (!this.backgroundBuilds || open.backgroundStarted) return;
    if (!(await this.seams.offers.offer(who, open.entry)).learn) return;
    open.backgroundStarted = true;
    open.builds.start();
    // Preparation of the next section and missing key points, while the learner's own work is idle (lane A).
    open.teacher.learning.start();
  }

  private events(c: Context<Env>) {
    const open = c.get('open');
    const { course } = open;
    open.streams += 1;
    const after = Number(c.req.query('after') ?? c.req.header('last-event-id') ?? 0);
    return streamSSE(c, async (stream) => {
      const queue: CourseEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = course.subscribe((event) => {
        queue.push(event);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });
      // Headers flush with the first write: send a comment at once.
      await stream.write(': open\n\n');
      // Rows the page missed between its first load and this stream, or before a reconnect. Events queued meanwhile
      // repeat some of them; only rows past the catch-up are kept.
      const reader = {};
      course.reached(reader, after);
      const missed = course.live.changesSince(after);
      if (missed === null) queue.unshift({ type: 'reset' });
      else {
        for (const event of queue) if (event.type === 'rows') event.changes = event.changes.filter((change) => change.seq > missed.last);
        if (missed.changes.length) queue.unshift({ type: 'rows', changes: missed.changes });
      }
      let lastPing = Date.now();
      while (!stream.aborted) {
        while (queue.length) {
          const event = queue.shift()!;
          if (event.type === 'rows') {
            const fresh = event.changes;
            if (!fresh.length) continue;
            await stream.writeSSE({ event: 'rows', id: String(fresh[fresh.length - 1].seq), data: JSON.stringify(fresh) });
            course.reached(reader, fresh[fresh.length - 1].seq);
          } else if (event.type === 'delta') {
            await stream.writeSSE({ event: 'delta', data: JSON.stringify(event) });
          } else {
            await stream.writeSSE({ event: 'reset', data: '{}' });
          }
        }
        if (Date.now() - lastPing > 15000) {
          await stream.write(': keep-alive\n\n');
          lastPing = Date.now();
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, 15000);
        });
        wake = null;
      }
      course.reached(reader, null);
      unsubscribe();
      open.streams -= 1;
      open.used = Date.now();
    });
  }

  /** Lets go of an open course (its turns stopped, its database closed), so a deployment can move or delete its folder;
   * the next request for it opens it again. */
  async release(key: string): Promise<void> {
    const open = this.open.get(key);
    if (!open) return;
    this.open.delete(key);
    open.builds.stop();
    await open.teacher.close();
    open.course.close();
  }

  /** Whether the course is open here with a turn still being written (host.writing). */
  writing(key: string): boolean {
    const open = this.open.get(key);
    // Background work (preparation, memory, key points, a step written ahead) can be stopped at any time.
    const background = new Set(['prepared_step', 'key_points', 'preparation', 'consolidation', 'memory', 'chapter_sheet']);
    return !!open && open.course.records.briefTurns().some((t) => t.status === 'running' && !background.has(t.channel));
  }

  /** Whether any open course has a turn being written that a restart should wait for (background work aside). */
  busy(): boolean {
    for (const key of this.open.keys()) if (this.writing(key)) return true;
    return false;
  }

  /** Closes the courses nobody has had open for `ms`: no page's event stream, no request, no turn being written. A host
   * with many courses calls it now and then, so a course is held only while it is in use. */
  async closeIdle(ms: number): Promise<void> {
    const now = Date.now();
    for (const [key, open] of [...this.open]) {
      if (open.streams > 0 || now - open.used < ms || this.writing(key)) continue;
      await this.release(key);
    }
  }

  async close(): Promise<void> {
    for (const { course, teacher, builds } of this.open.values()) {
      builds.stop();
      await teacher.close();
      course.close();
    }
    this.open.clear();
  }
}
