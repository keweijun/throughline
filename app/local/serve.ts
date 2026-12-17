// Starting the local server: the core's CourseServer over course folders, plus the built page. Used by the command
// (`serve`, `open`) and by the browser-test fixture hosts.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CourseServer } from '../core/server/server';
import type { ModelAccess } from '../core/model/runner';
import { codexModels, localSeams } from './seams';
import { LibraryCourses, libraryRoutes } from './library/routes';
import { settingsRoutes, TeacherSettings } from './settings';

/** Where the built page is: beside the sources in a checkout (app/dist/web). */
export const PAGE = resolve(import.meta.dir, '../dist/web');

export interface Started {
  port: number;
  url: string;
  server: CourseServer;
  stop(): Promise<void>;
}

export function startServer(options: { folders: string[]; library?: string; models?: ModelAccess; port?: number; page?: string; settings?: TeacherSettings }): Started {
  const page = options.page ?? PAGE;
  if (!existsSync(join(page, 'index.html'))) throw new Error(`The page is not built: run \`bun run build:web\` in app/ (looked in ${page})`);
  const courses = new LibraryCourses(options.folders, options.library);
  const server = new CourseServer(localSeams(courses, options.models ?? codexModels()));
  const app = server.app;
  libraryRoutes(app, courses, server);
  settingsRoutes(app, { settings: options.settings, models: options.models ? async () => [] : undefined });
  // The built page, with index.html for every other path (the page routes itself).
  app.get('*', async (c) => {
    const path = c.req.path === '/' ? '/index.html' : c.req.path;
    const file = Bun.file(join(page, path));
    if (!path.includes('..') && (await file.exists())) {
      const headers: Record<string, string> = { 'content-type': file.type };
      if (path.startsWith('/assets/')) headers['cache-control'] = 'public, max-age=31536000, immutable';
      return new Response(file, { headers });
    }
    return new Response(Bun.file(join(page, 'index.html')), { headers: { 'content-type': 'text/html; charset=utf-8' } });
  });
  const listening = Bun.serve({ port: options.port ?? 0, hostname: '127.0.0.1', fetch: app.fetch, idleTimeout: 0 });
  const port = listening.port!;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    server,
    async stop() {
      await server.close();
      listening.stop(true);
    },
  };
}
