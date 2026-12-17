// Starting the local server: the core's CourseServer over course folders, plus the built page. Used by the command
// (`serve`, `open`) and by the browser-test fixture hosts.

import { existsSync } from 'node:fs';
import { Hono } from 'hono';
import { dirname, join, resolve } from 'node:path';
import { CourseServer } from '../core/server/server';
import type { ModelAccess } from '../core/model/runner';
import { codexModels, localSeams } from './seams';
import type { Studio } from '../core/studio/studio';
import { LibraryCourses, libraryRoutes } from './library/routes';
import { packageRoutes } from './library/package-routes';
import { settingsRoutes, Seen, TeacherSettings } from './settings';
import { CodexStatus, checkRoutes, codexAnswers, codexChecks, probeModel } from './checks';
import { Launcher, launcherRoutes } from './launcher';
import { guard, hostRoutes, type SignIn } from './host';

/** Where the built page is: beside the sources in a checkout (app/dist/web). */
export const PAGE = resolve(import.meta.dir, '../dist/web');

export interface Started {
  port: number;
  url: string;
  server: CourseServer;
  stop(): Promise<void>;
}

export interface ServerOptions {
  folders: string[];
  library?: string;
  models?: ModelAccess;
  port?: number;
  page?: string;
  settings?: TeacherSettings;
  /** The Codex checks and the launcher the library shows; tests pass stand-ins. */
  checks?: CodexStatus;
  launcher?: Launcher;
  /** Studio over Codex (localStudio), or null for none (tests). */
  studio?: Studio | null;
  /** The learner's host (`throughline open`): requests pass the loopback guard and, with `signIn`, need the host key or
   * the sign-in cookie; `/api/shutdown` calls `onStop`. Without it (tests, the developer `serve`), nothing is guarded. */
  host?: { signIn: SignIn | null; onStop: (() => void) | null };
}

export function startServer(options: ServerOptions): Started {
  const page = options.page ?? PAGE;
  if (!existsSync(join(page, 'index.html'))) throw new Error(`The page is not built: run \`bun run build:web\` in app/ (looked in ${page})`);
  const courses = new LibraryCourses(options.folders, options.library);
  const server = new CourseServer(localSeams(courses, options.models ?? codexModels(), options.studio ?? null));
  let listeningPort = 0;
  // The guard must run before every route, so it sits on an outer app that mounts the server's (Hono applies middleware
  // only to routes added after it).
  const app: Hono<any> = options.host ? new Hono() : (server.app as unknown as Hono<any>);
  if (options.host) {
    app.use('*', guard(() => listeningPort, options.host.signIn));
    hostRoutes(app, { port: () => listeningPort, signIn: options.host.signIn, stop: options.host.onStop });
    app.route('/', server.app);
  }
  libraryRoutes(app, courses, server);
  packageRoutes(app, courses);
  const settings = options.settings ?? new TeacherSettings();
  const seen = new Seen(join(dirname(settings.path), 'seen.json'));
  settingsRoutes(app, { settings, seen, models: options.models ? async () => [] : undefined });
  checkRoutes(app, options.checks ?? new CodexStatus(codexChecks, async () => codexAnswers(await probeModel(settings))));
  launcherRoutes(app, options.launcher ?? new Launcher(), () => seen.all().includes('launcher'));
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
  listeningPort = port;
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
