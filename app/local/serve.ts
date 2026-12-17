// Starting the local server: the core's CourseServer over course folders, plus the built page. Used by the command
// (`serve`, `open`) and by the browser-test fixture hosts.

import { Hono } from 'hono';
import { CourseServer } from '../core/server/server';
import type { ModelAccess } from '../core/model/runner';
import { codexModels, localSeams } from './seams';
import type { Studio } from '../core/studio/studio';
import { LibraryCourses, libraryRoutes } from './library/routes';
import { settingsRoutes, TeacherSettings } from './settings';
import { guard, hostRoutes, type SignIn } from './host';
import { findPage, pageRoutes, PAGE_DIR } from './page';

/** Where the built page is in a checkout (app/dist/web); a compiled executable serves its embedded copy (local/page.ts). */
export const PAGE = PAGE_DIR;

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
  /** Studio over Codex (localStudio), or null for none (tests). */
  studio?: Studio | null;
  /** The learner's host (`throughline open`): requests pass the loopback guard and, with `signIn`, need the host key or
   * the sign-in cookie; `/api/shutdown` calls `onStop`. Without it (tests, the developer `serve`), nothing is guarded. */
  host?: { signIn: SignIn | null; onStop: (() => void) | null };
}

export function startServer(options: ServerOptions): Started {
  const page = findPage(options.page);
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
  settingsRoutes(app, { settings: options.settings, models: options.models ? async () => [] : undefined });
  // The built page, with index.html for every other path (the page routes itself).
  pageRoutes(app, page);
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
