import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Hono } from 'hono';
import { SignIn, guard, hostRoutes, hostKey, cookieName } from '../local/host';
import { fixtureCourse, tempDir } from './fixtures';

const APP = resolve(import.meta.dir, '..');

function app(signIn: SignIn | null) {
  const outer = new Hono();
  outer.use('*', guard(() => 8691, signIn));
  hostRoutes(outer, { port: () => 8691, signIn, stop: null });
  outer.get('/api/library', (c) => c.json({ ok: true }));
  outer.post('/api/library/open', (c) => c.json({ ok: true }));
  outer.get('/', (c) => c.text('page'));
  return (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) =>
    outer.fetch(new Request('http://127.0.0.1:8691' + path, { ...init, headers: { host: '127.0.0.1:8691', ...(init.headers ?? {}) } }));
}

describe('the host guard', () => {
  test('loopback name and port, same-origin pages, bounded bodies', async () => {
    const call = app(null);
    expect((await call('/api/library')).status).toBe(200);
    expect((await call('/api/library', { headers: { host: 'evil.example:8691' } })).status).toBe(403);
    expect((await call('/api/library', { headers: { origin: 'http://evil.example' } })).status).toBe(403);
    expect((await call('/api/library', { headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403);
    expect((await call('/api/library', { headers: { origin: 'http://localhost:8691', host: 'localhost:8691' } })).status).toBe(200);
    expect((await call('/api/library/open', { method: 'POST', headers: { 'content-length': String(2 * 1024 * 1024) } })).status).toBe(413);
    const res = await call('/api/library');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });

  test('the key or the sign-in cookie; a one-time code signs a browser in', async () => {
    const key = 'a'.repeat(64);
    const signIn = new SignIn(key);
    const call = app(signIn);
    const refused = await call('/api/library');
    expect(refused.status).toBe(401);
    expect(((await refused.json()) as { code: string }).code).toBe('not_signed_in');
    expect((await call('/api/health')).status).toBe(200); // open and stop probe it before signing in
    expect((await call('/api/library', { headers: { 'x-throughline-key': key } })).status).toBe(200);
    expect((await call('/api/library', { headers: { 'x-throughline-key': 'b'.repeat(64) } })).status).toBe(401);
    const { code } = (await (await call('/api/sign-in', { method: 'POST', headers: { 'x-throughline-key': key } })).json()) as { code: string };
    const signed = await call(`/?code=${code}&language=zh-CN`);
    expect(signed.status).toBe(303);
    expect(signed.headers.get('location')).toBe('/?language=zh-CN');
    const cookie = signed.headers.get('set-cookie')!;
    expect(cookie).toContain(`${cookieName(8691)}=${signIn.token}`);
    expect(cookie).toContain('HttpOnly');
    expect((await call('/api/library', { headers: { cookie: `${cookieName(8691)}=${signIn.token}` } })).status).toBe(200);
    // A code works once.
    expect((await call(`/?code=${code}`)).headers.get('set-cookie')).toBeNull();
  });

  test('the host key is kept across launches, user-only', () => {
    const root = tempDir();
    const key = hostKey(root);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(hostKey(root)).toBe(key);
    if (process.platform !== 'win32') expect((statSync(join(root, '.throughline', 'host.key')).mode & 0o777).toString(8)).toBe('600');
    expect(readdirSync(join(root, '.throughline'))).toEqual(['host.key']);
  });

  test('a damaged host key is replaced', () => {
    const root = tempDir();
    mkdirSync(join(root, '.throughline'));
    writeFileSync(join(root, '.throughline', 'host.key'), 'damaged');
    const key = hostKey(root);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(hostKey(root)).toBe(key);
  });

  test('first launches at once all get the same host key', async () => {
    for (let round = 0; round < 3; round++) {
      const root = tempDir();
      // Each process waits for the same moment, so they look for the key together.
      const at = Date.now() + 700;
      const script = `const { hostKey } = await import(${JSON.stringify(join(APP, 'local/host.ts'))}); while (Date.now() < ${at}); console.log(hostKey(${JSON.stringify(root)}));`;
      const keys = await Promise.all(Array.from({ length: 6 }, () => new Response(Bun.spawn([process.execPath, '-e', script], { cwd: APP, stdout: 'pipe' }).stdout).text()));
      expect([...new Set(keys.map((k) => k.trim()))]).toEqual([hostKey(root)]);
    }
  }, 30_000);
});

describe('throughline open and stop', () => {
  test('open starts a host, converts and opens a course, reuses the host; stop stops it', () => {
    const scratch = tempDir();
    const library = join(scratch, 'lib');
    fixtureCourse(4, join(library, 'quantum-v1'));
    const env = { ...process.env, THROUGHLINE_HOME: library, XDG_CONFIG_HOME: join(scratch, 'cfg'), HOME: scratch, CODEX_CLI_PATH: '/nonexistent/codex' };
    const run = (...args: string[]) => spawnSync('bun', ['local/cli.ts', ...args], { cwd: APP, env, encoding: 'utf8', timeout: 60_000 });
    try {
      const opened = run('open', 'quantum-v1', '--port', '8695', '--no-browser');
      expect(opened.stderr).toBe('');
      expect(opened.stdout).toMatch(/^Throughline is open at http:\/\/127\.0\.0\.1:8695\/\?code=[0-9a-f]{32}\n$/);
      const record = JSON.parse(readFileSync(join(library, '.throughline', 'host.json'), 'utf8'));
      expect(record.port).toBe(8695);
      expect(existsSync(join(library, 'quantum-v1', 'backups', 'course-format-4.sqlite3'))).toBe(true);
      // Open again: the same host answers.
      expect(run('open', '--no-browser').stdout).toContain('127.0.0.1:8695');
      expect(JSON.parse(readFileSync(join(library, '.throughline', 'host.json'), 'utf8')).pid).toBe(record.pid);
      expect(run('open', 'nope', '--no-browser').status).toBe(1);
    } finally {
      expect(run('stop').stdout).toBe('The learning host is stopping.\n');
    }
    Bun.sleepSync(1000);
    expect(run('stop').stdout).toBe('No learning host is running.\n');
    expect(existsSync(join(library, '.throughline', 'host.json'))).toBe(false);
  }, 90_000);

  test('two opens at once on one port leave one host, which stop then stops', async () => {
    // As when an update restarts the host on its port while the learner opens the launcher: both find no host and both
    // start one. The one that loses the port joins the winner instead of starting a second host elsewhere.
    const scratch = tempDir();
    const library = join(scratch, 'lib');
    const env = { ...process.env, THROUGHLINE_HOME: library, XDG_CONFIG_HOME: join(scratch, 'cfg'), HOME: scratch, CODEX_CLI_PATH: '/nonexistent/codex' };
    const open = () => Bun.spawn(['bun', 'local/cli.ts', 'open', '--port', '8696', '--no-browser'], { cwd: APP, env, stdout: 'pipe', stderr: 'pipe' });
    const run = (...args: string[]) => spawnSync('bun', ['local/cli.ts', ...args], { cwd: APP, env, encoding: 'utf8', timeout: 60_000 });
    try {
      const both = [open(), open()];
      const outputs = await Promise.all(both.map((child) => new Response(child.stdout).text()));
      for (const output of outputs) expect(output).toContain('http://127.0.0.1:8696/');
    } finally {
      expect(run('stop').stdout).toBe('The learning host is stopping.\n');
    }
    Bun.sleepSync(1000);
    expect(run('stop').stdout).toBe('No learning host is running.\n');
  }, 90_000);
});
