import { afterEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OperationError } from '../core/course/records';
import { startServer } from '../local/serve';
import { TeacherSettings } from '../local/settings';
import {
  assetName,
  checkUpdate,
  cleanupOldExecutable,
  clearUpdateCache,
  GIVE_UP_SECONDS,
  installUpdate,
  isCompiledExecutable,
  isDevVersion,
  KEEP_MS,
  LATEST_URL,
  newer,
  parseLatestVersion,
  parseSha256Sums,
  platformTarget,
  RESULT,
  STATUS,
  updateProgress,
  type UpdateResult,
} from '../local/updates';
import { REPO } from './fixtures';

const tempDirs: string[] = [];
function makeTmp(prefix = 'throughline-updates-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');

afterEach(() => {
  clearUpdateCache();
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('version comparison and parsing', () => {
  test('compares versions numerically and treats development checkouts as never behind', () => {
    expect(newer('0.10.0', '0.9.3')).toBe(true);
    expect(newer('0.5.2', '0.5.1')).toBe(true);
    expect(newer('1.0.0', '0.99.9')).toBe(true);
    expect(newer('1.0.1', '1.0')).toBe(true);
    expect(newer('0.5.1', '0.5.1')).toBe(false);
    expect(newer('0.5.0', '0.5.1')).toBe(false);
    expect(newer('1.0.0', '1.0')).toBe(false);
    expect(newer('0.6.0', 'development')).toBe(false);
    expect(newer('1.0.1', '1.0.0-dev')).toBe(false);
    expect(newer('1.0.0-dev', '0.9.0')).toBe(false);
    expect(isDevVersion('development')).toBe(true);
    expect(isDevVersion('1.0.0-dev')).toBe(true);
    expect(isDevVersion('1.0.0')).toBe(false);
  });

  test('parses latest version from package.json and pyproject.toml', () => {
    expect(parseLatestVersion('{"name":"throughline","version":"1.2.3"}')).toBe('1.2.3');
    expect(parseLatestVersion('[project]\nname = "throughline"\nversion = "0.52.1"\n')).toBe('0.52.1');
    expect(parseLatestVersion('no version here')).toBeNull();
  });

  test('parses SHA256SUMS entries', () => {
    const hashA = 'a'.repeat(64);
    const hashB = 'B'.repeat(64);
    const text = `${hashA}  throughline-linux-x64\r\n${hashB} *throughline-windows-x64.exe\r\n`;
    expect(parseSha256Sums(text, 'throughline-linux-x64')).toBe(hashA);
    expect(parseSha256Sums(text, 'throughline-windows-x64.exe')).toBe('b'.repeat(64));
    expect(parseSha256Sums(text, 'throughline-darwin-arm64')).toBeNull();
  });

  test('detects compiled executable vs bun runtime', () => {
    expect(isCompiledExecutable('/home/user/.bun/bin/bun')).toBe(false);
    expect(isCompiledExecutable('C:\\Users\\u\\.bun\\bin\\bun.exe')).toBe(false);
    expect(isCompiledExecutable('/home/user/.local/bin/throughline')).toBe(true);
    expect(isCompiledExecutable('C:\\Users\\u\\AppData\\Local\\Programs\\Throughline\\throughline.exe')).toBe(true);
  });

  test('LATEST_URL points to app/package.json on stable and pyproject.toml carries the same version', () => {
    expect(LATEST_URL).toBe('https://raw.githubusercontent.com/keweijun/throughline/stable/app/package.json');
    const rel = LATEST_URL.replace('https://raw.githubusercontent.com/keweijun/throughline/stable/', '');
    const pkgText = readFileSync(join(REPO, rel), 'utf8');
    const tomlText = readFileSync(join(REPO, 'pyproject.toml'), 'utf8');
    const appVersion = parseLatestVersion(pkgText);
    const pyVersion = parseLatestVersion(tomlText);
    expect(appVersion).toBeTruthy();
    expect(pyVersion).toBe(appVersion);
  });
});

describe('update check caching and HTTP routes', () => {
  test('caches for 6 hours unless fresh, supports THROUGHLINE_UPDATE_URL, and does not cache failures', async () => {
    const dir = makeTmp();
    const versionFile = join(dir, 'package.json');
    writeFileSync(versionFile, JSON.stringify({ name: 'throughline', version: '9.0.0' }));
    const fileUrl = pathToFileURL(versionFile).href;

    let clock = 10_000;
    const first = await checkUpdate(false, { url: fileUrl, version: '1.0.0', now: () => clock });
    expect(first).toEqual({ version: '1.0.0', latest: '9.0.0', available: true });

    // Change the file on disk; within 6 hours the cached answer is reused.
    writeFileSync(versionFile, JSON.stringify({ name: 'throughline', version: '1.0.0' }));
    clock += KEEP_MS - 1000;
    expect((await checkUpdate(false, { url: fileUrl, version: '1.0.0', now: () => clock })).available).toBe(true);

    // Passing fresh=true bypasses the cache.
    expect((await checkUpdate(true, { url: fileUrl, version: '1.0.0', now: () => clock })).available).toBe(false);

    // After 6 hours, cache expires even without fresh=true.
    writeFileSync(versionFile, JSON.stringify({ name: 'throughline', version: '2.0.0' }));
    clock += KEEP_MS + 1;
    expect((await checkUpdate(false, { url: fileUrl, version: '1.0.0', now: () => clock })).latest).toBe('2.0.0');

    // Missing file fails with update_check_failed and does not poison cache on recovery.
    rmSync(versionFile);
    let caught: unknown = null;
    try {
      await checkUpdate(true, { url: fileUrl, version: '1.0.0', now: () => clock });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(OperationError);
    expect((caught as OperationError).code).toBe('update_check_failed');
  });

  test('mounts /api/about, /api/update, and /api/update/install on startServer', async () => {
    const dir = makeTmp();
    const remoteFile = join(dir, 'pyproject.toml');
    writeFileSync(remoteFile, '[project]\nname = "throughline"\nversion = "9.0.0"\n');
    const prevEnv = process.env.THROUGHLINE_UPDATE_URL;
    process.env.THROUGHLINE_UPDATE_URL = pathToFileURL(remoteFile).href;

    let studioBusy = false;
    const started = startServer({
      folders: [],
      library: join(dir, 'library'),
      settings: new TeacherSettings(join(dir, 'settings.json')),
      updates: {
        stateDir: join(dir, 'state'),
        version: '0.5.1',
        studioBusy: () => studioBusy,
      },
    });

    try {
      const about = await fetch(`${started.url}/api/about`).then((r) => r.json());
      expect(about).toEqual({ version: '0.5.1' });

      const check1 = await fetch(`${started.url}/api/update`).then((r) => r.json());
      expect(check1).toEqual({ version: '0.5.1', latest: '9.0.0', available: true });

      writeFileSync(remoteFile, 'version = "0.5.1"\n');
      const cachedCheck = await fetch(`${started.url}/api/update`).then((r) => r.json());
      expect(cachedCheck.available).toBe(true);

      const freshCheck = await fetch(`${started.url}/api/update?fresh=1`).then((r) => r.json());
      expect(freshCheck.available).toBe(false);

      rmSync(remoteFile);
      const missing = await fetch(`${started.url}/api/update?fresh=1`);
      expect(missing.status).toBe(502);
      expect((await missing.json()).code).toBe('update_check_failed');

      const prog = await fetch(`${started.url}/api/update/install`).then((r) => r.json());
      expect(prog).toEqual({ update: null });

      studioBusy = true;
      const busy = await fetch(`${started.url}/api/update/install`, { method: 'POST', body: '{}' });
      expect(busy.status).toBe(409);
      expect((await busy.json()).code).toBe('studio_running');
    } finally {
      if (prevEnv === undefined) delete process.env.THROUGHLINE_UPDATE_URL;
      else process.env.THROUGHLINE_UPDATE_URL = prevEnv;
      await started.stop();
    }
  });

  test('POST /api/restart releases the port and starts the same program again on it, unless Studio is busy', async () => {
    const dir = makeTmp();
    let studioBusy = true;
    const calls: string[] = [];
    const spawned: { exe?: string; args?: string[] } = {};
    const started = startServer({
      folders: [],
      library: join(dir, 'library'),
      settings: new TeacherSettings(join(dir, 'settings.json')),
      updates: {
        stateDir: join(dir, 'state'),
        studioBusy: () => studioBusy,
        executable: '/opt/throughline',
        release: () => void calls.push('release'),
        spawnRestart: (exe, args) => void (Object.assign(spawned, { exe, args }), calls.push("spawn")),
        exit: () => void calls.push('exit'),
      },
    });
    try {
      const busy = await fetch(`${started.url}/api/restart`, { method: 'POST', body: '{}' });
      expect([busy.status, (await busy.json()).code]).toEqual([409, 'studio_running']);
      studioBusy = false;
      const ok = await fetch(`${started.url}/api/restart`, { method: 'POST', body: '{}' });
      expect(await ok.json()).toEqual({ restarting: true });
      for (let i = 0; i < 40 && calls.length < 3; i++) await Bun.sleep(25);
      expect(calls).toEqual(['release', 'spawn', 'exit']);
      expect(spawned).toEqual({ exe: '/opt/throughline', args: ['open', '--port', String(started.port), '--no-browser'] });
    } finally {
      await started.stop();
    }
  });

  test('POST /api/restart is refused by a server that cannot release its port', async () => {
    const dir = makeTmp();
    const started = startServer({ folders: [], library: join(dir, 'library'), settings: new TeacherSettings(join(dir, 'settings.json')), updates: { stateDir: join(dir, 'state') } });
    try {
      const refused = await fetch(`${started.url}/api/restart`, { method: 'POST', body: '{}' });
      expect([refused.status, (await refused.json()).code]).toEqual([409, 'restart_unavailable']);
    } finally {
      await started.stop();
    }
  });
});

describe('binary self-update swap and status files', () => {
  test('downloads, verifies SHA256SUMS, swaps exe to .old, writes status files, releases, and spawns open', async () => {
    const dir = makeTmp();
    const state = join(dir, '.throughline');
    const binDir = join(dir, 'bin');
    mkdirSync(binDir, { recursive: true });
    const exePath = join(binDir, 'throughline');
    const oldBytes = Buffer.from('#!/bin/sh\necho 1.0.0\n');
    const newBytes = Buffer.from('#!/bin/sh\necho 1.1.0\n');
    writeFileSync(exePath, oldBytes, { mode: 0o755 });

    const target = platformTarget();
    const asset = assetName(target);
    const sums = `${sha256(newBytes)}  ${asset}\n`;

    const srv = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === '/package.json') return Response.json({ version: '1.1.0' });
        if (path === '/SHA256SUMS') return new Response(sums);
        if (path === `/${asset}`) return new Response(newBytes);
        return new Response('not found', { status: 404 });
      },
    });

    const events: string[] = [];
    let spawned: { exe: string; args: string[] } | null = null;
    try {
      const base = `http://127.0.0.1:${srv.port}`;
      let doneResult!: UpdateResult;
      const done = new Promise<void>((resolve) => {
        void installUpdate(state, 8765, {
          version: '1.0.0',
          updateUrl: `${base}/package.json`,
          downloadUrl: base,
          target,
          executable: exePath,
          release: async () => {
            events.push('release');
          },
          spawnRestart: (exe, args) => {
            events.push('spawn');
            spawned = { exe, args };
          },
          exit: () => {
            events.push('exit');
          },
          onDone: (result) => {
            doneResult = result;
            resolve();
          },
        }).then((rec) => {
          expect(rec.state).toBe('running');
          expect(rec.from).toBe('1.0.0');
          expect(rec.to).toBe('1.1.0');
        });
      });

      await done;
      expect(doneResult.ok).toBe(true);
      expect(doneResult.version).toBe('1.1.0');
      expect(events).toEqual(['release', 'spawn', 'exit']);
      expect(spawned!).toEqual({ exe: exePath, args: ['open', '--port', '8765', '--no-browser'] });

      // Binary swapped in place and old binary preserved at <exe>.old until next start.
      expect(readFileSync(exePath)).toEqual(newBytes);
      expect(readFileSync(`${exePath}.old`)).toEqual(oldBytes);
      if (process.platform !== 'win32') {
        expect(statSync(exePath).mode & 0o111).toBeGreaterThan(0);
      }

      // Status files written cleanly.
      const resultFile = JSON.parse(readFileSync(join(state, RESULT), 'utf8'));
      expect(resultFile.ok).toBe(true);
      expect(resultFile.version).toBe('1.1.0');
      // Still running from the old version's point of view until the new version reports in.
      expect(updateProgress(state, { version: '1.0.0' })?.state).toBe('running');

      // Once the new version runs, progress clears update.json and update-result.json.
      expect(updateProgress(state, { version: '1.1.0' })).toBeNull();
      expect(existsSync(join(state, STATUS))).toBe(false);
      expect(existsSync(join(state, RESULT))).toBe(false);

      // Startup cleanup removes `<exe>.old`.
      expect(cleanupOldExecutable(exePath)).toBe(true);
      expect(existsSync(`${exePath}.old`)).toBe(false);
      expect(cleanupOldExecutable(exePath)).toBe(false);
    } finally {
      srv.stop(true);
    }
  });

  test('refuses checksum mismatch without touching the installed executable', async () => {
    const dir = makeTmp();
    const state = join(dir, '.throughline');
    const exePath = join(dir, 'throughline');
    const original = Buffer.from('original-binary');
    writeFileSync(exePath, original);

    const target = platformTarget();
    const asset = assetName(target);
    const srv = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname;
        if (path === '/package.json') return Response.json({ version: '1.2.0' });
        if (path === '/SHA256SUMS') return new Response(`${'0'.repeat(64)}  ${asset}\n`);
        if (path === `/${asset}`) return new Response('tampered-binary');
        return new Response('not found', { status: 404 });
      },
    });

    try {
      const base = `http://127.0.0.1:${srv.port}`;
      let doneResult!: UpdateResult;
      await new Promise<void>((resolve, reject) => {
        installUpdate(state, 8765, {
          version: '1.0.0',
          updateUrl: `${base}/package.json`,
          downloadUrl: base,
          target,
          executable: exePath,
          spawnRestart: () => {
            throw new Error('must not restart on checksum mismatch');
          },
          exit: () => {
            throw new Error('must not exit on checksum mismatch');
          },
          onDone: (r) => {
            doneResult = r;
            resolve();
          },
        }).catch(reject);
      });

      expect(doneResult.ok).toBe(false);
      expect(doneResult.message).toContain('Checksum mismatch');
      expect(readFileSync(exePath)).toEqual(original);
      expect(existsSync(`${exePath}.old`)).toBe(false);

      const prog = updateProgress(state, { version: '1.0.0' });
      expect(prog?.state).toBe('failed');
      expect(prog?.message).toContain('Checksum mismatch');
    } finally {
      srv.stop(true);
    }
  });

  test('refuses when already up to date, already running, non-compiled, or timed out', async () => {
    const dir = makeTmp();
    const state = join(dir, '.throughline');
    const versionFile = join(dir, 'package.json');
    writeFileSync(versionFile, JSON.stringify({ version: '1.0.0' }));
    const fileUrl = pathToFileURL(versionFile).href;

    // Not available when same version.
    await expect(installUpdate(state, 8765, { version: '1.0.0', updateUrl: fileUrl, executable: join(dir, 'throughline') })).rejects.toMatchObject({
      code: 'update_not_available',
    });

    // Not compiled when running under bun without explicit executable override.
    writeFileSync(versionFile, JSON.stringify({ version: '2.0.0' }));
    clearUpdateCache();
    await expect(installUpdate(state, 8765, { version: '1.0.0', updateUrl: fileUrl })).rejects.toMatchObject({
      code: 'update_not_compiled',
    });

    // Already running in update.json refuses a second start.
    mkdirSync(state, { recursive: true });
    writeFileSync(
      join(state, STATUS),
      JSON.stringify({ state: 'running', from: '1.0.0', to: '2.0.0', started: Date.now() / 1000, log: join(state, 'update.log') }),
    );
    await expect(installUpdate(state, 8765, { version: '1.0.0', updateUrl: fileUrl, executable: join(dir, 'throughline') })).rejects.toMatchObject({
      code: 'update_running',
    });

    // Expired update.json transitions to failed.
    writeFileSync(
      join(state, STATUS),
      JSON.stringify({ state: 'running', from: '1.0.0', to: '2.0.0', started: Date.now() / 1000 - GIVE_UP_SECONDS - 10, log: join(state, 'update.log') }),
    );
    const timedOut = updateProgress(state, { version: '1.0.0' });
    expect(timedOut?.state).toBe('failed');
    expect(timedOut?.message).toContain('did not finish in 20 minutes');
  });
});
