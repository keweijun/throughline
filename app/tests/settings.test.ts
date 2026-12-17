import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { Hono } from 'hono';
import { Seen, TeacherSettings, settingsRoutes, smallModel } from '../local/settings';
import { locked, writeJson } from '../local/userfiles';
import { OperationError } from '../core/course/records';
import { REPO, tempDir } from './fixtures';

const PYTHON = join(REPO, '.venv/bin/python');

describe('per-user files', () => {
  test('a write keeps the keys this version does not know', () => {
    const path = join(tempDir(), 'settings.json');
    writeFileSync(path, JSON.stringify({ model: 'a', from_a_newer_version: { x: 1 } }));
    const settings = new TeacherSettings(path);
    settings.save({ model: 'gpt-6.1-sol', effort: 'high', service_tier: 'priority' });
    const stored = JSON.parse(readFileSync(path, 'utf8'));
    expect(stored.from_a_newer_version).toEqual({ x: 1 });
    expect(stored).toMatchObject({ model: 'gpt-6.1-sol', effort: 'high', small_model: '', small_effort: '', service_tier: 'priority' });
  });

  test('teacher settings: defaults, validation, overrides for one run, the small model', () => {
    const path = join(tempDir(), 'settings.json');
    expect(new TeacherSettings(path).current()).toEqual({ model: '', small_model: '', effort: 'medium', small_effort: '', service_tier: '' });
    expect(() => new TeacherSettings(path).save({ effort: 'ultra' })).toThrow(OperationError);
    writeFileSync(path, '{not json');
    expect(() => new TeacherSettings(path).current()).toThrow('Could not read teacher settings');
    writeFileSync(path, JSON.stringify({ model: 'saved', effort: 'low' }));
    const run = new TeacherSettings(path, { model: 'flag' });
    expect(run.public()).toMatchObject({ model: 'flag', effort: 'low', overridden: true });
    expect(smallModel({ ...run.current(), small_model: '' })).toBe('gpt-6.1-terra');
    expect(smallModel({ ...run.current(), small_model: 'teacher' })).toBe('flag');
  });

  test('seen.json: dismissed once, kept, unknown keys kept', () => {
    const path = join(tempDir(), 'seen.json');
    writeFileSync(path, JSON.stringify({ seen: ['welcome'], other: true }));
    const seen = new Seen(path);
    expect(seen.add('studio-intro')).toEqual(['welcome', 'studio-intro']);
    expect(seen.add('welcome')).toEqual(['welcome', 'studio-intro']);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ seen: ['welcome', 'studio-intro'], other: true });
    writeFileSync(path, 'garbage');
    expect(seen.all()).toEqual([]); // unreadable means nothing dismissed yet
  });

  test('the routes answer as the Python host does', async () => {
    const folder = tempDir();
    const app = new Hono();
    let changed = 0;
    settingsRoutes(app, { settings: new TeacherSettings(join(folder, 'settings.json')), models: async () => [{ id: 'm' }], changed: () => changed++ });
    const call = (path: string, init?: RequestInit) => app.fetch(new Request('http://x' + path, init));
    const json = { 'content-type': 'application/json' };
    expect(await (await call('/api/seen')).json()).toEqual({ seen: [] });
    expect(await (await call('/api/seen', { method: 'POST', headers: json, body: '{"id":"welcome"}' })).json()).toEqual({ seen: ['welcome'] });
    expect(JSON.parse(readFileSync(join(folder, 'seen.json'), 'utf8'))).toEqual({ seen: ['welcome'] });
    const saved = await (await call('/api/settings', { method: 'PUT', headers: json, body: '{"model":"x","effort":"high"}' })).json();
    expect(saved).toMatchObject({ model: 'x', effort: 'high', overridden: false });
    expect(changed).toBe(1);
    expect(await (await call('/api/models')).json()).toEqual({ models: [{ id: 'm' }] });
    const broken = new Hono();
    settingsRoutes(broken, { settings: new TeacherSettings(join(folder, 'settings.json')), models: async () => Promise.reject(new Error('Codex was not found')) });
    expect((await broken.fetch(new Request('http://x/api/models'))).status).toBe(502);
  });

  test.skipIf(!existsSync(PYTHON))('the lock is the Python app\'s: a Python writer waits for ours, and keeps our change', async () => {
    const path = join(tempDir(), 'studio.json');
    // We hold the lock; Python's write_json waits until we let go, then merges onto our change.
    let pythonDone = false;
    const child = locked(path, () => {
      writeJson(path, { ours: 1 });
      const started = spawn(PYTHON, ['-c', `import sys; from throughline.userfiles import write_json; write_json(sys.argv[1], {'theirs': 2})`, path], { cwd: REPO });
      started.on('exit', () => (pythonDone = true));
      Bun.sleepSync(400);
      expect(pythonDone).toBe(false); // waiting on our lock
      return started;
    });
    await new Promise((done) => child.on('exit', done));
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ ours: 1, theirs: 2 });
  });
});
