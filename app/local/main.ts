// The local command: `convert` a course folder, or `serve` course folders on loopback with the built page.
//
//   bun local/main.ts convert <folder> [--dry-run]
//   bun local/main.ts serve <folder>... [--port 8641] [--library <folder>] [--model <id>] [--tier <id>] [--fake-model]
//
// `serve` converts any folder still in the old format first (backing up the old file), then serves it.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { convert, needsConversion } from '../core/convert/convert';
import { CourseServer } from '../core/server/server';
import { FolderCourses, codexModels, localSeams } from './seams';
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
    const folders = args.filter((a) => !a.startsWith('--'));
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
    const server = new CourseServer(localSeams(new FolderCourses(folders, library), models));
    const app = server.app;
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
