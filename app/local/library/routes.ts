// The library on the local server: the `Courses` seam over a library folder (plus folders named on the command line),
// conversion of an old-format course when it is first opened, with progress the library card shows, and the
// /api/library routes the page calls (throughline/server/app.py `Courses`).
//
//   GET    /api/library                              courses, the open one, the trash
//   POST   /api/library/open {name}                  open a course: converts it first if needed (progress on its card)
//   PUT    /api/library/courses/:name/title {title}  course.rename
//   PUT    /api/library/courses/:name/archived {archived}
//   DELETE /api/library/courses/:name                to the trash (refused while a lesson is being written)
//   POST   /api/library/trash/:entry/restore
//   POST   /api/library/show, /api/library/trash/show   open the folder in the file manager
//
// A course URL names the course by key (`courseKey`): its folder name plus a short hash of its path.

import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { Hono } from 'hono';
import type { CourseEntry, Courses, Identity } from '../../core/server/seams';
import type { CourseServer } from '../../core/server/server';
import type { Studio } from '../../core/studio/studio';
import { OperationError } from '../../core/course/records';
import { convert, needsConversion } from '../../core/convert/convert';
import { execute } from '../../core/ops/registry';
import { courseKey } from '../seams';
import { writeGuard } from './moving';
import { coursePath } from './paths';
import { forget, isCourse, listCourses, restore, setArchived, summary, trash, trashDir, trashed, type Summary } from './library';
import { openPath } from './opener';

export type Conversion = { phase: 'converting' | 'failed'; step: string; error?: string };

/** Courses as folders: every course folder in the library, and folders named on the command line. Listing never
 * converts; `find` (which every course request goes through) converts an old-format course first. */
export class LibraryCourses implements Courses {
  readonly root: string | null;
  readonly initial: string | null;
  active: string | null;
  private extra: string[];
  /** Conversions running or failed, by folder. */
  readonly conversions = new Map<string, Conversion>();
  private running = new Map<string, Promise<void>>();

  /** `folders` named on the command line, then the library `root` (the order FolderCourses took them in). */
  constructor(folders: string[] = [], root?: string | null) {
    this.root = root ? resolve(root) : null;
    this.extra = folders.map((f) => resolve(f));
    this.initial = this.extra[0] ?? null;
    this.active = this.initial;
  }

  folders(): string[] {
    const found = [...this.extra];
    if (this.root && existsSync(this.root)) {
      for (const s of readdirSync(this.root)) {
        const folder = join(this.root, s);
        if (!found.includes(folder) && isCourse(folder)) found.push(folder);
      }
    }
    return found;
  }

  async list(): Promise<CourseEntry[]> {
    const out: CourseEntry[] = [];
    for (const folder of this.folders()) {
      let title = basename(folder);
      try {
        title = ((await summary(folder)).title as string) || title;
      } catch {
        // listed by its folder name
      }
      out.push({ key: courseKey(folder), title, folder });
    }
    return out;
  }

  async find(_who: Identity, key: string): Promise<CourseEntry | null> {
    const folder = this.folders().find((f) => courseKey(f) === key);
    if (!folder) return null;
    await this.ready(folder);
    return { key, title: basename(folder), folder };
  }

  async current(_who: Identity): Promise<CourseEntry | null> {
    if (!this.active || !isCourse(this.active)) return null;
    await this.ready(this.active);
    return { key: courseKey(this.active), title: basename(this.active), folder: this.active };
  }

  /** Converts the course at `folder` if it is still in the old format; one conversion per course at a time. */
  async ready(folder: string): Promise<void> {
    if (!needsConversion(join(folder, 'course.sqlite3'))) return;
    let running = this.running.get(folder);
    if (!running) {
      running = this.convertNow(folder).finally(() => this.running.delete(folder));
      this.running.set(folder, running);
    }
    await running;
  }

  private async convertNow(folder: string): Promise<void> {
    this.conversions.set(folder, { phase: 'converting', step: 'reading' });
    // Let the page see the card change before the conversion takes the thread (a large course takes a few seconds).
    await new Promise((done) => setTimeout(done, 0));
    try {
      // The converter logs as each phase ends: read, then wrote, then verified.
      const next: Record<string, string> = { read: 'writing', wrote: 'verifying', verified: 'switching' };
      convert(folder, { log: (line) => this.conversions.set(folder, { phase: 'converting', step: next[line.split(' ')[0]] ?? 'converting' }) });
      this.conversions.delete(folder);
      forget(folder);
    } catch (error) {
      this.conversions.set(folder, { phase: 'failed', step: 'failed', error: (error as Error).message });
      throw new OperationError((error as { code?: string }).code ?? 'conversion_failed', `This course could not be converted: ${(error as Error).message}`);
    }
  }
}

/** Mounts the library routes. `server` lets go of a course before it moves to the trash. */
export function libraryRoutes(
  app: Hono<any>,
  courses: LibraryCourses,
  server: CourseServer,
  options: { open?: (path: string) => unknown; studio?: Studio | null } = {},
) {
  const open = options.open ?? openPath;
  const root = () => {
    if (!courses.root) throw new OperationError('no_library', 'This host was started for a single course');
    return courses.root;
  };
  const named = (name: string) => {
    const path = coursePath(root(), name);
    if (!isCourse(path)) throw new OperationError('unknown_course', `No course named ${name} in ${root()}`);
    return path;
  };
  app.get('/api/library', async (c) => {
    const listed: Summary[] = courses.root ? await listCourses(courses.root) : [];
    for (const folder of courses.folders()) if (!listed.some((s) => s.path === folder)) listed.unshift(await summary(folder).catch((e) => ({ name: basename(folder), path: folder, error: String(e.message) })));
    for (const course of listed) {
      course.key = courseKey(course.path);
      const conversion = courses.conversions.get(course.path);
      if (conversion) course.convert = conversion;
      if (options.studio) {
        const activity = options.studio.activity(course.path);
        course.studio = activity.waiting.length ? 'waiting' : activity.running.length ? 'working' : null;
        course.makers = options.studio.makers(course.name);
      }
    }
    return c.json({
      root: courses.root,
      active: courses.active,
      courses: listed,
      making: options.studio?.making() ?? [],
      trash: courses.root ? trashed(courses.root).map(({ id, name, title, deleted }) => ({ id, name, title, deleted })) : [],
      trash_folder: courses.root ? trashDir(courses.root) : null,
    });
  });

  app.post('/api/library/open', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { name?: string };
    const path = named(String(body.name ?? ''));
    await courses.ready(path);
    courses.active = path;
    return c.json({ active: path, key: courseKey(path) });
  });

  app.put('/api/library/courses/:name/title', async (c) => {
    const name = c.req.param('name');
    const path = named(name);
    const body = (await c.req.json().catch(() => ({}))) as { title?: unknown };
    await courses.ready(path);
    const result = (await execute(path, { op: 'course.rename', title: body.title }, { guard: writeGuard })) as { course: { title: string } };
    forget(path);
    return c.json({ name, title: result.course.title });
  });

  app.put('/api/library/courses/:name/archived', async (c) => {
    const name = c.req.param('name');
    named(name);
    const body = (await c.req.json().catch(() => ({}))) as { archived?: unknown };
    return c.json(setArchived(root(), name, !!body.archived));
  });

  app.delete('/api/library/courses/:name', async (c) => {
    const name = c.req.param('name');
    const path = named(name);
    const key = courseKey(path);
    // Studio working in the course (a turn, or a question waiting for the learner): refused, as Courses.delete did.
    const studio = options.studio?.activity(path);
    const making = options.studio?.makers(name).some((thread) => options.studio!.state(thread));
    if (making || (studio && (studio.running.length || studio.waiting.length)))
      throw new OperationError('course_busy', 'Studio is working in this course. Wait for it to finish, or stop it, then delete the course.');
    if (server.writing(key)) throw new OperationError('course_busy', 'Something is being written in this course. Wait for it to finish, then delete the course.');
    await server.release(key);
    if (courses.active === path) courses.active = null;
    const entry = await trash(root(), name);
    options.studio?.move(path, entry.path); // the course's chats go with it to the trash
    return c.json({ id: entry.id, name: entry.name, title: entry.title, deleted: entry.deleted });
  });

  app.post('/api/library/trash/:entry/restore', (c) => {
    const restored = restore(root(), c.req.param('entry'));
    options.studio?.move(restored.trash_path, restored.path);
    options.studio?.arrived(restored.name);
    return c.json({ name: restored.name, title: restored.title });
  });

  app.post('/api/library/show', (c) => c.json(open(root())));
  app.post('/api/library/trash/show', (c) => {
    const folder = trashDir(root());
    mkdirSync(folder, { recursive: true });
    return c.json(open(folder));
  });
}
