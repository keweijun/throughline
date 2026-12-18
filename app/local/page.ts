// The built page (app/dist/web, `bun run build:web`), wherever it is: in a checkout it is read from disk; in the
// compiled executable it is embedded by `bun build --compile --asset=dist/web` (scripts/build.ts) and read from
// `Bun.embeddedFiles`, where each file is a Blob named `web/<path>` with its content type already set.
//
// Bun-packaging-specific, so it uses Bun APIs directly: Bun.embeddedFiles, Bun.file.

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Hono } from 'hono';

/** Where the built page is in a checkout: beside the sources (app/dist/web). */
export const PAGE_DIR = resolve(import.meta.dir, '../dist/web');

const IMMUTABLE = 'public, max-age=31536000, immutable';
const HTML = 'text/html; charset=utf-8';

export interface Page {
  /** Where the page comes from, for messages: a folder, or "embedded". */
  source: string;
  /** The file at a URL path such as `/assets/x.js`, or null when there is none. */
  file(path: string): Promise<Blob | null>;
}

/** The page embedded in this executable, or null when running from sources (nothing embedded). */
export function embeddedPage(files: readonly Blob[] = Bun.embeddedFiles): Page | null {
  const named = files.map((f) => [(f as Blob & { name?: string }).name ?? '', f] as const);
  // The prefix is whatever `--asset` put before index.html (`web/` for --asset=dist/web).
  const index = named.filter(([name]) => name === 'index.html' || name.endsWith('/index.html')).sort((a, b) => a[0].length - b[0].length)[0];
  if (!index) return null;
  const prefix = index[0].slice(0, -'index.html'.length);
  const byPath = new Map<string, Blob>();
  for (const [name, blob] of named) if (name.startsWith(prefix)) byPath.set('/' + name.slice(prefix.length), blob);
  return { source: 'embedded', file: async (path) => byPath.get(path) ?? null };
}

/** The page built into a folder (app/dist/web by default). */
export function folderPage(dir: string = PAGE_DIR): Page | null {
  if (!existsSync(join(dir, 'index.html'))) return null;
  return {
    source: dir,
    async file(path) {
      if (path.includes('..') || path.includes('\0')) return null;
      const file = Bun.file(join(dir, path));
      return (await file.exists()) ? file : null;
    },
  };
}

/** The page this process serves: a folder when one is named, else the embedded page, else app/dist/web. Throws when
 * there is none, with what to do about it. */
export function findPage(dir?: string): Page {
  const page = dir ? folderPage(dir) : (embeddedPage() ?? folderPage());
  if (!page) throw new Error(`The page is not built: run \`bun run build:web\` in app/ (looked in ${dir ?? PAGE_DIR})`);
  return page;
}

/** Serves the page: its files, with long caching for the hashed `/assets/`, and index.html for every other path (the
 * page routes itself). Mount it after every API route. */
export function pageRoutes(app: Hono<any>, page: Page) {
  app.get('*', async (c) => {
    const path = c.req.path === '/' ? '/index.html' : c.req.path;
    const file = path.includes('..') ? null : await page.file(path);
    if (file) {
      const headers: Record<string, string> = { 'content-type': file.type || 'application/octet-stream' };
      if (path.startsWith('/assets/')) headers['cache-control'] = IMMUTABLE;
      return new Response(file, { headers });
    }
    const index = await page.file('/index.html');
    return new Response(index, { headers: { 'content-type': HTML } });
  });
}
