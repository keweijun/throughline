// Studio's routes (throughline/server/app.py, "Studio"), over core/studio/studio.ts. Studio works for one course, or
// with `scope=library` for the library page before a course is open. Requests name the course by `?course=<key>`, as
// the Courses seam gives it, instead of the old one-open-course host.
//
//   GET    /api/studio[?course|scope]              available, access, choice, threads
//   GET    /api/studio/events                      Studio's notifications (SSE `studio` events: {method, params})
//   GET    /api/studio/activity[?course|scope]     running and waiting threads, chat count; never starts the agent
//   GET    /api/studio/skills, /search?q=          the composer's `$` and `@`
//   GET    /api/studio/threads/:id                 a chat's history
//   PUT    /api/studio/threads/:id                 rename          DELETE ... archive
//   POST   /api/studio/threads/:id/interrupt       Stop            POST .../course  file a library chat under a course
//   POST   /api/studio/messages                    send or steer   POST /api/studio/requests/:id  answer an approval
//   POST   /api/studio/files?name=                 attach a file   POST /api/studio/files/open    open a linked file
//   GET/PUT /api/studio/access, PUT /api/studio/model, POST /api/studio/sandbox
//   POST   /api/images, GET /api/images/:name      attached images (scope as above)

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Context, Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { LIBRARY, Studio, StudioError, messageInput, type StudioService } from './studio';
import { openLink, sourceLocation } from './files';
import type { CourseEntry, Identity, Seams } from '../server/seams';
import type { Course } from '../course/course';
import { executeOn } from '../ops/registry';
import type { Doc } from '../db/record';

const IMAGES = 'answer_images'; // the folder keeps its first name, from when only answers had images
const IMAGE_NAME = /^[0-9a-f]{64}\.(png|jpg|gif|webp)$/;
const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

function imageKind(data: Uint8Array): string | null {
  const head = (n: number) => Buffer.from(data.subarray(0, n));
  if (head(8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (head(3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'jpg';
  if (['GIF87a', 'GIF89a'].includes(head(6).toString('latin1'))) return 'gif';
  if (head(4).toString('latin1') === 'RIFF' && Buffer.from(data.subarray(8, 12)).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/** Stores an image by content and returns its name; the same image saved twice is one file (images.save). */
export function saveImage(folder: string, data: Uint8Array): string {
  const suffix = imageKind(data);
  if (!suffix) throw new StudioError('unsupported_image', 'Attach a PNG, JPEG, GIF or WebP image');
  const name = createHash('sha256').update(data).digest('hex') + '.' + suffix;
  const dir = join(folder, IMAGES);
  mkdirSync(dir, { recursive: true });
  if (!existsSync(join(dir, name))) {
    writeFileSync(join(dir, name + '.partial'), data);
    renameSync(join(dir, name + '.partial'), join(dir, name));
  }
  return name;
}

export function imagePath(folder: string, name: unknown): string {
  const path = typeof name === 'string' && IMAGE_NAME.test(name) ? join(folder, IMAGES, name) : null;
  if (!path || !existsSync(path) || !statSync(path).isFile()) throw new StudioError('unknown_image', 'Unknown image');
  return path;
}

type Opened = { entry: CourseEntry; course: Course };
type Env = { Variables: { who: Identity } };

/** What the routes need from the server: the course a key names (opened), or the active course when omitted. */
export interface StudioPlaces {
  open(who: Identity, key: string): Promise<Opened | null>;
  current?(who: Identity): Promise<Opened | null>;
}

export function studioRoutes(app: Hono<Env>, seams: Seams, places: StudioPlaces): void {
  // Each request's Studio: the one the deployment gives the person asking. Without one, Studio is unavailable.
  const studioOf = (c: Context<Env>): StudioService => {
    const found = seams.studio?.(c.get('who'));
    if (!found) throw new StudioError('studio_unavailable', 'Studio is not available here');
    return found;
  };

  /** The course a request names (its folder), or LIBRARY with `scope=library`, and the person's Studio. */
  async function scoped(c: Context<Env>): Promise<{ course: string; opened: Opened | null; studio: StudioService }> {
    const studio = studioOf(c);
    if (c.req.query('scope') === 'library') {
      if (!studio.library) throw new StudioError('no_library', 'This host was started for a single course');
      return { course: LIBRARY, opened: null, studio };
    }
    const key = c.req.query('course');
    const opened = key ? await places.open(c.get('who'), key) : ((await places.current?.(c.get('who'))) ?? null);
    if (!opened) throw new StudioError('unknown_course', 'No such course');
    return { course: resolve(opened.entry.folder), opened, studio };
  }

  // A course the person may only read (a host's reader): its chats can be read, nothing can be sent, changed or answered.
  const writable = async (c: Context<Env>, opened: Opened | null) => {
    if (opened && !(await seams.offers.offer(c.get('who'), opened.entry)).learn) throw new StudioError('read_only', 'This course is read-only for you');
  };
  for (const path of ['/api/studio/messages', '/api/studio/threads/*', '/api/studio/files', '/api/studio/files/open', '/api/images'])
    app.on(['POST', 'PUT', 'DELETE'], path, async (c, next) => {
      const key = c.req.query('course');
      const opened = key ? await places.open(c.get('who'), key) : c.req.query('scope') === 'library' ? null : ((await places.current?.(c.get('who'))) ?? null);
      await writable(c, opened);
      await next();
    });

  const json = async (c: Context<Env>) => (c.req.header('content-type')?.includes('json') ? ((await c.req.json()) as Doc) : {});

  app.get('/api/studio', async (c) => {
    if (!seams.studio?.(c.get('who')))
      return c.json({ available: false, error: 'Studio is not available here', access: null, choice: { model: '', effort: '' }, threads: [] });
    const { course, studio } = await scoped(c);
    try {
      await studio.ready();
      return c.json({ available: true, access: studio.access(), choice: studio.choice(), threads: await studio.threads(course) });
    } catch (error) {
      if (!(error instanceof StudioError) || error.code !== 'studio_unavailable') throw error;
      return c.json({ available: false, error: error.message, access: studio.access(), choice: studio.choice(), threads: [] });
    }
  });

  app.get('/api/studio/events', (c) => {
    const studio = studioOf(c);
    return streamSSE(c, async (stream) => {
      const queue: { method: string; params: unknown }[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = studio.subscribe((event: { method: string; params: unknown }) => {
        queue.push(event);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });
      await stream.write(': open\n\n');
      while (!stream.aborted) {
        while (queue.length) await stream.writeSSE({ event: 'studio', data: JSON.stringify(queue.shift()) });
        await new Promise<void>((done) => {
          wake = done;
          setTimeout(done, 15000);
        });
        wake = null;
        if (!queue.length && !stream.aborted) await stream.write(': keep-alive\n\n');
      }
      unsubscribe();
    });
  });

  app.get('/api/studio/activity', async (c) => {
    const { course, studio } = await scoped(c);
    return c.json(studio.activity(course));
  });
  app.get('/api/studio/skills', async (c) => {
    const { course, studio } = await scoped(c);
    return c.json({ skills: await studio.skills(course) });
  });
  app.get('/api/studio/search', async (c) => {
    const q = c.req.query('q') ?? '';
    const { course, studio } = await scoped(c);
    return c.json({ files: q.trim() ? await studio.search(course, q) : [] });
  });
  app.get('/api/studio/threads/:id', async (c) => {
    const { course, studio } = await scoped(c);
    return c.json(await studio.history(course, c.req.param('id')));
  });
  app.put('/api/studio/threads/:id', async (c) => {
    const body = await json(c);
    if (typeof body.name !== 'string') throw new StudioError('invalid_request', 'name must be a string');
    const { course, studio } = await scoped(c);
    return c.json(await studio.rename(course, c.req.param('id'), body.name));
  });
  app.delete('/api/studio/threads/:id', async (c) => {
    const { course, studio } = await scoped(c);
    return c.json(await studio.archive(course, c.req.param('id')));
  });
  app.post('/api/studio/threads/:id/interrupt', async (c) => {
    const { course, studio } = await scoped(c);
    return c.json(await studio.interrupt(course, c.req.param('id')));
  });

  // A library chat that made a course moves to it, so the course's Studio lists it from then on.
  app.post('/api/studio/threads/:id/course', async (c) => {
    const body = await json(c);
    const studio = studioOf(c);
    const root = studio.library;
    const name = body.name;
    if (!root || typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(name) || !existsSync(join(root, name, 'course.sqlite3')))
      throw new StudioError('unknown_course', `No course named ${String(name)} in the library`);
    return c.json(studio.refile(c.req.param('id'), resolve(root, name)));
  });

  // A file Codex linked in a reply: a source of the open course opens in its reader, anything else on this computer.
  app.post('/api/studio/files/open', async (c) => {
    const body = await json(c);
    const { course, opened, studio } = await scoped(c);
    const base = studio.library ?? course;
    const line = typeof body.line === 'number' && Number.isInteger(body.line) && body.line >= 1 ? body.line : null;
    if (typeof body.path !== 'string' || !body.path.trim() || body.path.length > 4096) throw new StudioError('invalid_request', 'path must name a file');
    const path = resolvePath(body.path, base);
    if (opened) {
      const ref = sourceLocation(opened.course, path, line);
      if (ref && ref.unit_id !== 'page-1' && ref.unit_id !== 'line-1') {
        const units = ((await executeOn(opened.course, { op: 'source.read', ...ref })) as { units: { id: string }[] }).units;
        if (!units.some((u) => u.id === ref.unit_id)) ref.unit_id = 'line-1';
      }
      if (ref) return c.json({ source: ref });
    }
    return c.json(openLink(path));
  });

  app.post('/api/studio/messages', async (c) => {
    const { course, opened, studio } = await scoped(c);
    const body = await json(c);
    const folder = course === LIBRARY ? studio.intake() : opened!.entry.folder;
    const list = <T>(v: unknown) => (Array.isArray(v) ? (v as T[]) : []);
    const images = list<string>(body.images).map((name) => imagePath(folder, name));
    const items = messageInput(
      typeof body.text === 'string' ? body.text : '',
      list<{ start: number; end: number }>(body.elements),
      list<{ name: string; path: string }>(body.skills),
      list<{ name: string; path: string }>(body.mentions),
      images,
      typeof body.context === 'string' ? body.context : null,
    );
    if (!items.length) throw new StudioError('empty_studio_message', 'Write a message or attach something');
    return c.json(await studio.send(course, typeof body.thread_id === 'string' ? body.thread_id : null, items));
  });

  app.post('/api/studio/requests/:id', async (c) => c.json(studioOf(c).answer(c.req.param('id'), await json(c))));
  app.get('/api/studio/access', async (c) => c.json(await studioOf(c).checkedAccess()));
  app.put('/api/studio/access', async (c) => {
    const body = await json(c);
    if (typeof body.full_access !== 'boolean') throw new StudioError('invalid_request', 'full_access must be true or false');
    return c.json(studioOf(c).setFullAccess(body.full_access));
  });
  app.post('/api/studio/sandbox', async (c) => c.json(await studioOf(c).setUpSandbox()));
  app.put('/api/studio/model', async (c) => {
    const body = await json(c);
    return c.json(studioOf(c).setChoice(body.model ?? '', body.effort ?? ''));
  });

  app.post('/api/studio/files', async (c) => {
    const { course, opened, studio } = await scoped(c);
    // Before a course exists, files wait in the library's intake, dated; the path returned is the library's.
    const today = new Date();
    const date = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const folder = course === LIBRARY ? join(studio.intake(), date) : undefined;
    const root = course === LIBRARY ? studio.library! : opened!.entry.folder;
    return c.json(await Studio.upload(root, c.req.query('name') ?? '', c.req.raw.body, folder));
  });

  // Images attached to answers, side questions and notes belong to the course and work without Studio; only the
  // library's intake needs it.
  const imageFolder = async (c: Context<Env>) => {
    if (c.req.query('scope') === 'library') return (await scoped(c)).studio.intake();
    const key = c.req.query('course');
    const opened = key ? await places.open(c.get('who'), key) : ((await places.current?.(c.get('who'))) ?? null);
    if (!opened) throw new StudioError('unknown_course', 'No such course');
    return opened.entry.folder;
  };
  app.post('/api/images', async (c) => {
    const folder = await imageFolder(c);
    return c.json({ image: saveImage(folder, new Uint8Array(await c.req.arrayBuffer())) });
  });
  app.get('/api/images/:name', async (c) => {
    const path = imagePath(await imageFolder(c), c.req.param('name'));
    return new Response(Bun.file(path), { headers: { 'content-type': IMAGE_TYPES[path.split('.').pop()!] } });
  });

}

/** The file a link names: absolute as written (with ~ expanded), or relative to the folder Codex worked in. */
function resolvePath(raw: string, base: string): string {
  let path = raw.trim();
  if (path === '~' || path.startsWith('~/')) path = join(process.env.HOME ?? '', path.slice(1));
  return resolve(base, path);
}
