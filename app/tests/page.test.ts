import { describe, expect, test } from 'bun:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { embeddedPage, folderPage, pageRoutes, type Page } from '../local/page';
import { tempDir } from './fixtures';

function named(name: string, body: string, type: string): Blob {
  return Object.assign(new Blob([body], { type }), { name });
}

async function serve(page: Page) {
  const app = new Hono();
  app.get('/api/x', (c) => c.json({ x: 1 }));
  pageRoutes(app, page);
  return async (path: string) => {
    const response = await app.request(path);
    return { status: response.status, type: response.headers.get('content-type'), cache: response.headers.get('cache-control'), body: await response.text() };
  };
}

describe('the page', () => {
  test('from a folder: files, long caching for assets only, index.html for every other path', async () => {
    const dir = tempDir();
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html>index');
    writeFileSync(join(dir, 'assets/app-1.js'), 'js');
    writeFileSync(join(dir, 'favicon.svg'), '<svg/>');
    const get = await serve(folderPage(dir)!);
    expect(await get('/')).toMatchObject({ status: 200, body: '<!doctype html>index', cache: null });
    expect((await get('/')).type).toContain('text/html');
    expect(await get('/assets/app-1.js')).toMatchObject({ body: 'js', cache: 'public, max-age=31536000, immutable' });
    expect((await get('/assets/app-1.js')).type).toContain('javascript');
    expect(await get('/favicon.svg')).toMatchObject({ type: 'image/svg+xml', cache: null });
    expect(await get('/course/x/route')).toMatchObject({ body: '<!doctype html>index', type: 'text/html; charset=utf-8' });
    expect(await get('/../package.json')).toMatchObject({ body: '<!doctype html>index' });
    expect(await get('/api/x')).toMatchObject({ body: '{"x":1}' });
    expect(folderPage(join(dir, 'missing'))).toBeNull();
  });

  test('embedded by --asset=dist/web: named web/<path>, with their types', async () => {
    expect(embeddedPage([])).toBeNull();
    const page = embeddedPage([
      named('web/index.html', 'embedded index', 'text/html;charset=utf-8'),
      named('web/assets/app-1.js', 'js', 'text/javascript;charset=utf-8'),
      named('other/thing.txt', 'no', 'text/plain'),
    ])!;
    const get = await serve(page);
    expect(await get('/')).toMatchObject({ body: 'embedded index' });
    expect(await get('/assets/app-1.js')).toMatchObject({ body: 'js', type: 'text/javascript;charset=utf-8', cache: 'public, max-age=31536000, immutable' });
    expect(await get('/thing.txt')).toMatchObject({ body: 'embedded index' });
  });
});
