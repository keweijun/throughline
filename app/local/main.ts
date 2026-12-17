// The local command: `convert` a course folder, or `serve` course folders on loopback with the built page.
//
//   bun local/main.ts convert <folder> [--dry-run]
//   bun local/main.ts serve <folder>... [--port 8641] [--library <folder>] [--model <id>] [--tier <id>] [--fake-model] [--fake-studio]
//   bun local/main.ts serve --copy-of <course folder> --into <new folder> [...]
//
// `serve` converts any folder still in the old format first (backing up the old file), then serves it. `--copy-of`
// first copies a course (its database and sources, without the running app's lock file) into a new folder and serves
// the copy, so a learner's live course is only read, never opened by this app.

import { copyFileSync, cpSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { convert, needsConversion } from '../core/convert/convert';
import { CourseServer } from '../core/server/server';
import { settingsRoutes, TeacherSettings } from './settings';
import { codexModels, localSeams, localStudio } from './seams';
import { LibraryCourses, libraryRoutes } from './library/routes';
import { CodexAgent } from '../core/studio/codex-agent';
import type { ModelAccess } from '../core/model/runner';

const PAGE = resolve(import.meta.dir, '../dist/web');

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const value = args[index + 1];
  args.splice(index, 2);
  return value;
}

async function main() {
  const args = process.argv.slice(2);
  const command = args.shift();
  if (command === 'convert') {
    const dry = args.includes('--dry-run');
    const folder = args.find((a) => !a.startsWith('--'));
    if (!folder) throw new Error('usage: convert <folder> [--dry-run]');
    const report = convert(folder, { dryRun: dry, log: (line) => console.log(line) });
    console.log(JSON.stringify(report, null, 1));
    return;
  }
  if (command === 'serve') {
    const port = Number(flag(args, '--port') ?? 8641);
    const library = flag(args, '--library');
    const model = flag(args, '--model');
    const tier = flag(args, '--tier');
    const fake = args.includes('--fake-model');
    const copyOf = flag(args, '--copy-of');
    const into = flag(args, '--into');
    const folders = args.filter((a) => !a.startsWith('--'));
    if (copyOf) {
      if (!into) throw new Error('--copy-of needs --into <new folder>');
      if (existsSync(into)) throw new Error(`${into} already exists; name a new folder`);
      mkdirSync(into, { recursive: true });
      for (const name of ['course.sqlite3', 'course.sqlite3-wal']) if (existsSync(join(copyOf, name))) copyFileSync(join(copyOf, name), join(into, name));
      if (existsSync(join(copyOf, 'sources'))) cpSync(join(copyOf, 'sources'), join(into, 'sources'), { recursive: true });
      console.log(`Copied ${copyOf} to ${into}`);
      folders.push(into);
    }
    for (const folder of folders) {
      if (existsSync(join(folder, 'course.sqlite3')) && needsConversion(join(folder, 'course.sqlite3'))) {
        console.log(`Converting ${folder}`);
        const report = convert(folder, { log: (line) => console.log('  ' + line) });
        console.log(`  converted in ${report.seconds.total.toFixed(1)} s; ${report.bytes.before} → ${report.bytes.after} bytes; backup ${report.backup}`);
      }
    }
    let models: ModelAccess = codexModels({ model, serviceTier: tier });
    if (fake) {
      const { Scripted } = await import('../tests/scripted');
      models = new Scripted();
    }
    // Studio over Codex's App Server, or with --fake-studio a scripted one (tests/fake-studio.ts) and its own studio.json.
    const fakeStudio = args.includes('--fake-studio');
    const studio = fakeStudio
      ? localStudio(library ?? null, new CodexAgent(['bun', resolve(import.meta.dir, '../tests/fake-studio.ts'), join(folders[0] ?? '.', '.fake-studio.log')]), join(folders[0] ?? '.', '.fake-studio.json'))
      : localStudio(library ?? null);
    const courses = new LibraryCourses(folders, library);
    const server = new CourseServer(localSeams(courses, models, studio));
    const app = server.app;
    libraryRoutes(app, courses, server);
    // Settings, the model list and dismissed tips, per user (local/settings.ts).
    settingsRoutes(app, { settings: new TeacherSettings(undefined, { model, service_tier: tier }), models: fakeStudio ? async () => [] : undefined });
    // The built page, with index.html for every other path (the page routes itself).
    app.get('*', async (c) => {
      const path = c.req.path === '/' ? '/index.html' : c.req.path;
      const file = Bun.file(join(PAGE, path));
      if (!path.includes('..') && (await file.exists())) {
        const headers: Record<string, string> = { 'content-type': file.type };
        if (path.startsWith('/assets/')) headers['cache-control'] = 'public, max-age=31536000, immutable';
        return new Response(file, { headers });
      }
      return new Response(Bun.file(join(PAGE, 'index.html')), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    });
    const listening = Bun.serve({ port, hostname: '127.0.0.1', fetch: app.fetch, idleTimeout: 0 });
    console.log(`Throughline (rewrite) on http://127.0.0.1:${listening.port}`);
    const stop = async () => {
      await server.close();
      listening.stop();
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return;
  }
  console.log('usage: bun local/main.ts convert <folder> [--dry-run] | serve <folder>... [--port N]');
  process.exit(2);
}

await main();
