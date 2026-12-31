// The course package routes of the local server (throughline/server/app.py, ADR 0020). A package to import is uploaded
// first, so the learner can see what it holds and choose how to take it; it waits in the library's own folder until
// imported or dropped. Sharing names a course of the library; the package is written whether or not it is open.
//
//   POST   /api/library/packages                     the package file as the body: {token, ...inspectPackage, name}
//   POST   /api/library/packages/:token {mode, name} import it: {name, title}
//   DELETE /api/library/packages/:token              drop it
//   GET    /api/library/courses/:name/package        what each share level would hold: {name, levels}
//   GET    /api/library/courses/:name/package/:level the package, as a download

import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Hono } from 'hono';
import type { Studio } from '../../core/studio/studio';
import { OperationError } from '../../core/course/records';
import { LEVELS, MODES, SUFFIX, exportCourse, importPackage, inspectPackage, suggestedName, summary } from '../packages';
import { forget, isCourse } from './library';
import { coursePath, ownDir } from './paths';
import type { LibraryCourses } from './routes';

const TOKEN = /^[0-9a-f]{32}$/;

export function packageRoutes(app: Hono<any>, courses: LibraryCourses, studio?: Studio | null) {
  const root = () => {
    if (!courses.root) throw new OperationError('no_library', 'This host was started for a single course');
    return courses.root;
  };
  const folder = () => join(ownDir(root()), 'packages');
  const waiting = (token: string) => {
    const path = join(folder(), token + SUFFIX);
    if (!TOKEN.test(token) || !existsSync(path)) throw new OperationError('unknown_package', 'This package is no longer waiting; choose it again');
    return path;
  };
  const named = (name: string) => {
    const path = coursePath(root(), name);
    if (!isCourse(path)) throw new OperationError('unknown_course', `No course named ${name} in ${root()}`);
    return path;
  };

  app.post('/api/library/packages', async (c) => {
    mkdirSync(folder(), { recursive: true });
    const token = crypto.randomUUID().replaceAll('-', '');
    const path = join(folder(), token + SUFFIX);
    try {
      const body = c.req.raw.body;
      if (body) await pipeline(Readable.fromWeb(body as any), createWriteStream(path));
      else writeFileSync(path, '');
      const view = inspectPackage(path);
      return c.json({ token, ...view, name: suggestedName(root(), view.name) });
    } catch (error) {
      rmSync(path, { force: true });
      throw error;
    }
  });

  app.post('/api/library/packages/:token', async (c) => {
    const path = waiting(c.req.param('token'));
    const body = (await c.req.json().catch(() => ({}))) as { mode?: unknown; name?: unknown };
    if (!(MODES as readonly unknown[]).includes(body.mode)) return c.json({ detail: 'mode must be continue, fresh or fresh-with-notes' }, 422);
    if (body.name !== undefined && body.name !== null && typeof body.name !== 'string') return c.json({ detail: 'name must be a string' }, 422);
    const result = await importPackage(path, root(), { name: (body.name as string) || null, mode: body.mode as string });
    studio?.arrived(result.name);
    rmSync(path, { force: true });
    return c.json({ name: result.name, title: result.title });
  });

  app.delete('/api/library/packages/:token', (c) => {
    rmSync(waiting(c.req.param('token')), { force: true });
    return c.json({ dropped: true });
  });

  app.get('/api/library/courses/:name/package', async (c) => {
    const path = named(c.req.param('name'));
    await courses.ready(path);
    const levels = await summary(path);
    forget(path);
    return c.json({ name: c.req.param('name'), levels });
  });

  app.get('/api/library/courses/:name/package/:level', async (c) => {
    const level = c.req.param('level');
    if (!(LEVELS as readonly string[]).includes(level)) return c.json({ detail: 'level must be route, lessons or everything' }, 422);
    const name = c.req.param('name');
    const path = named(name);
    await courses.ready(path);
    const work = mkdtempSync(join(tmpdir(), 'throughline-export-'));
    try {
      const file = join(work, name + SUFFIX);
      await exportCourse(path, file, level);
      const data = readFileSync(file);
      return new Response(data, {
        headers: {
          'content-type': 'application/zip',
          'content-length': String(statSync(file).size),
          'content-disposition': `attachment; filename="${name}${SUFFIX}"`,
        },
      });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
}
