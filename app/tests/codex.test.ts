import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CodexRunner, THREADS, listModels } from '../core/model/codex.ts';
import { Prompt, type ModelEvent } from '../core/model/runner.ts';

const FAKE = [process.execPath, resolve(import.meta.dir, 'fake-codex.ts')];
const SCRIPTED = ['FAKE_CODEX_MODE', 'FAKE_CODEX_REPLY', 'FAKE_CODEX_LOG', 'FAKE_CODEX_ERROR_INFO', 'THROUGHLINE_CONFIG'];
let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'codex-test-'));
  // The fake server inherits these; a config file that does not exist keeps the learner's saved codex out of it.
  process.env.THROUGHLINE_CONFIG = join(tmp, 'settings.json');
  process.env.FAKE_CODEX_LOG = join(tmp, 'calls');
  THREADS.reset();
});

afterEach(async () => {
  await THREADS.drain();
  for (const name of SCRIPTED) delete process.env[name];
  THREADS.reset();
  rmSync(tmp, { recursive: true, force: true });
});

type Call = [string, Record<string, any>];

async function calls(): Promise<Call[]> {
  await THREADS.drain(); // background deletions write calls too
  const folder = join(tmp, 'calls');
  let files: string[] = [];
  try {
    files = readdirSync(folder).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
  return files.map((f) => JSON.parse(readFileSync(join(folder, f), 'utf-8')));
}

async function turn(prompt: Prompt, runner = new CodexRunner({ command: FAKE, model: 'm' }), signal = new AbortController().signal) {
  const events: ModelEvent[] = [];
  await runner.run(prompt, { cwd: tmp, emit: (e) => events.push(e), signal });
  return events;
}

const teaching = (request: string) => new Prompt('Teacher instructions and route', request);

describe('CodexRunner', () => {
  test('a completed turn streams the final phase, then one final, then complete with summed usage', async () => {
    process.env.FAKE_CODEX_REPLY = 'Hello lesson.';
    const events = await turn(new Prompt(null, 'teach'));
    expect(events.filter((e) => e.kind === 'delta').map((e) => (e as { text: string }).text).join('')).toBe('Hello lesson.');
    expect(events.filter((e) => e.kind === 'delta').length).toBeGreaterThan(1);
    expect(events.slice(-2)).toEqual([
      { kind: 'final', text: 'Hello lesson.' },
      { kind: 'complete', usage: { inputTokens: 220, cachedInputTokens: 160, outputTokens: 14, totalTokens: 234 } },
    ]);
    const starts = (await calls()).filter(([m]) => m === 'thread/start');
    expect(starts.map(([, p]) => [p.ephemeral, 'developerInstructions' in p])).toEqual([[true, false]]);
  });

  test('a teaching prompt sends its instructions as developer instructions and its request as the turn input', async () => {
    await turn(teaching('Teach step 1'), new CodexRunner({ command: FAKE, model: 'm', serviceTier: 'priority', effort: 'high' }));
    const all = await calls();
    const [, start] = all.find(([m]) => m === 'thread/start')!;
    expect(start).toMatchObject({
      developerInstructions: 'Teacher instructions and route',
      ephemeral: false,
      model: 'm',
      serviceTier: 'priority',
      approvalPolicy: 'never',
      sandbox: 'read-only',
      config: { model_reasoning_effort: 'high' },
    });
    const [, turnStart] = all.find(([m]) => m === 'turn/start')!;
    expect(turnStart.input).toEqual([{ type: 'text', text: 'Teach step 1' }]);
    expect(turnStart.effort).toBe('high');
  });

  test('a teaching turn is reverted and archived, and the next one unarchives and resumes its thread', async () => {
    await turn(teaching('Teach step 1'));
    await turn(teaching('Teach step 2'));
    const all = await calls();
    const lending = ['thread/start', 'thread/unarchive', 'thread/resume', 'thread/revert', 'thread/archive'];
    expect(all.filter(([m]) => lending.includes(m)).map(([m]) => m)).toEqual([
      'thread/start', 'thread/revert', 'thread/archive',
      'thread/unarchive', 'thread/resume', 'thread/revert', 'thread/archive',
    ]);
    const threads = all.filter(([m]) => m === 'thread/start' || m === 'thread/resume').map(([, p]) => p);
    expect([threads[1].threadId, threads[1].excludeTurns]).toEqual(['t1', true]);
    expect(new Set(threads.map((p) => p.developerInstructions))).toEqual(new Set(['Teacher instructions and route']));
    expect(all.filter(([m]) => m === 'turn/start').map(([, p]) => p.input[0].text)).toEqual(['Teach step 1', 'Teach step 2']);
    expect(all.filter(([m]) => m === 'thread/revert').map(([, p]) => p.beforeTurnId)).toEqual(['u', 'u']);
    // The first turn in a folder sweeps the teaching threads an earlier run left, not the learner's own.
    const deleted = all.filter(([m]) => m === 'thread/delete').map(([, p]) => p.threadId);
    expect(deleted.sort()).toEqual(['old', 'older']);
  });

  test('a lost thread is replaced, and a Codex that cannot revert gets ephemeral threads', async () => {
    process.env.FAKE_CODEX_MODE = 'lost';
    await turn(teaching('one'));
    await turn(teaching('two'));
    let starts = (await calls()).filter(([m]) => m === 'thread/start' || m === 'thread/resume').map(([m, p]) => [m, p.ephemeral ?? null]);
    expect(starts).toEqual([['thread/start', false], ['thread/resume', null], ['thread/start', false]]);
    expect((await calls()).filter(([m]) => m === 'thread/revert').length).toBe(2);

    rmSync(join(tmp, 'calls'), { recursive: true, force: true });
    THREADS.reset();
    process.env.FAKE_CODEX_MODE = 'revert-unsupported';
    await turn(teaching('one'));
    await turn(teaching('two'));
    starts = (await calls()).filter(([m]) => m === 'thread/start' || m === 'thread/resume').map(([m, p]) => [m, p.ephemeral ?? null]);
    expect(starts).toEqual([['thread/start', false], ['thread/start', true]]);
    expect(THREADS.enabled).toBe(false);
  });

  test('a failed turn rejects with advice first, then what Codex said', async () => {
    process.env.FAKE_CODEX_MODE = 'fail';
    const events: ModelEvent[] = [];
    const run = new CodexRunner({ command: FAKE }).run(teaching('x'), { cwd: tmp, emit: (e) => events.push(e), signal: new AbortController().signal });
    expect(run).rejects.toThrow(
      'Your Codex usage limit is reached. Lessons continue once it resets; Codex shows when. (You hit your limit)',
    );
    await run.catch(() => {});
    expect(events).toEqual([]);
    // The failed turn's thread is not lent again.
    expect((await calls()).filter(([m]) => m === 'thread/delete').map(([, p]) => p.threadId)).toContain('t1');
  });

  test('an unknown failure reason reports the summary with what Codex said', async () => {
    process.env.FAKE_CODEX_MODE = 'fail';
    process.env.FAKE_CODEX_ERROR_INFO = 'other';
    expect(turn(new Prompt(null, 'x'))).rejects.toThrow('Model turn did not complete successfully: You hit your limit');
  });

  test('cancelling sends turn/interrupt and resolves quietly', async () => {
    process.env.FAKE_CODEX_MODE = 'silent';
    const controller = new AbortController();
    const events: ModelEvent[] = [];
    const started = performance.now();
    const run = new CodexRunner({ command: FAKE }).run(teaching('x'), { cwd: tmp, emit: (e) => events.push(e), signal: controller.signal });
    setTimeout(() => controller.abort(), 500);
    await run;
    expect(performance.now() - started).toBeLessThan(5000);
    expect(events).toEqual([]);
    const all = await calls();
    expect(all.filter(([m]) => m === 'turn/interrupt').map(([, p]) => p)).toEqual([{ threadId: 't1', turnId: 'u' }]);
    expect(all.some(([m]) => m === 'thread/revert')).toBe(false);
  });

  test('cancelling before a turn starts stops at once', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await turn(new Prompt(null, 'x'), undefined, controller.signal)).toEqual([]);
  });

  test('a request from Codex is refused with -32601 and the turn goes on', async () => {
    process.env.FAKE_CODEX_MODE = 'request';
    const events = await turn(new Prompt(null, 'x'));
    expect(events.at(-1)?.kind).toBe('complete');
    const replies = (await calls()).filter(([m]) => m === 'reply').map(([, r]) => r);
    expect(replies).toEqual([{ id: 'ask-1', error: { code: -32601, message: 'Interactive tool requests are unavailable' } }]);
  });

  test('a Codex that will not start reports what it wrote', async () => {
    const script = [process.execPath, '-e', 'console.error("Not logged in"); process.exit(1)'];
    expect(turn(new Prompt(null, 'x'), new CodexRunner({ command: script }))).rejects.toThrow(
      'Model connection closed before completion: Not logged in',
    );
  });
});

test('closing a course deletes its idle threads', async () => {
  await turn(teaching('one'));
  await THREADS.close(tmp, FAKE);
  expect((await calls()).filter(([m]) => m === 'thread/delete').map(([, p]) => p.threadId)).toContain('t1');
  expect(THREADS.idle.size).toBe(0);
});

test('listModels follows pages and hides hidden models', async () => {
  const script = `
const pages = {'': {data: [{id: 'a', displayName: 'A', isDefault: true, supportedReasoningEfforts: [{reasoningEffort: 'low'}],
                            serviceTiers: [{id: 'priority', name: 'Fast', description: '2x speed'}]}, {id: 'secret', hidden: true}], nextCursor: 'p2'},
               p2: {data: [{id: 'b', description: 'Small'}], nextCursor: null}};
for await (const line of console) {
  const r = JSON.parse(line);
  if (r.method === 'initialize') console.log(JSON.stringify({id: r.id, result: {}}));
  if (r.method === 'model/list') console.log(JSON.stringify({id: r.id, result: pages[r.params.cursor ?? '']}));
}`;
  expect(await listModels([process.execPath, '-e', script])).toEqual([
    { id: 'a', name: 'A', description: '', default: true, efforts: ['low'], tiers: [{ id: 'priority', name: 'Fast', description: '2x speed' }] },
    { id: 'b', name: 'b', description: 'Small', default: false, efforts: [], tiers: [] },
  ]);
});
