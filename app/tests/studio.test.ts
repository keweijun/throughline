// Studio over a scripted App Server (tests/fake-studio.ts), ported from tests/test_studio.py: the same requests through
// the HTTP routes, the same messages Codex receives.
import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { convert } from '../core/convert/convert';
import { CourseServer } from '../core/server/server';
import type { Offers } from '../core/server/seams';
import { FolderCourses, localSeams, localStudio } from '../local/seams';
import { CodexAgent } from '../core/studio/codex-agent';
import { LIMITS, Studio, StudioError, TIMEOUTS, messageInput } from '../core/studio/studio';
import { execute } from '../core/ops/registry';
import { fixtureCourse, tempDir } from './fixtures';
import { Scripted } from './scripted';

const FAKE = join(import.meta.dir, 'fake-studio.ts');
type Doc = Record<string, any>;

class Harness {
  root = tempDir();
  library = join(this.root, 'library');
  course = join(this.library, 'waves');
  log = join(this.root, 'server.log');
  config = join(this.root, 'config', 'studio.json');
  server!: CourseServer;
  studio!: Studio;
  courses!: FolderCourses;
  key = '';
  offers!: Offers;

  async open(mode: string[] = [], windows = false, command?: string[] | (() => string[])) {
    if (!existsSync(this.course)) {
      fixtureCourse(7, this.course);
      convert(this.course);
    }
    this.studio = localStudio(this.library, new CodexAgent(command ?? ['bun', FAKE, this.log, ...mode]), this.config);
    if (windows) (this.studio as unknown as { host: { windows: boolean } }).host.windows = true;
    // Its own Offers, so a test that narrows what this harness offers leaves every other server as it was.
    this.courses = new FolderCourses([], this.library);
    const seams = localSeams(this.courses, new Scripted(), this.studio);
    this.offers = { ...seams.offers };
    this.server = new CourseServer({ ...seams, offers: this.offers });
    this.key = ((await (await this.call('/api/session')).json()) as { courses: { key: string }[] }).courses[0].key;
    return this;
  }

  call(path: string, init?: RequestInit) {
    return this.server.app.fetch(new Request('http://127.0.0.1' + path, init));
  }

  /** A Studio path for the course. */
  at(path: string) {
    return path + (path.includes('?') ? '&' : '?') + 'course=' + encodeURIComponent(this.key);
  }

  async get(path: string) {
    return (await this.call(this.at(path))).json() as Promise<Doc>;
  }

  async post(path: string, body: unknown = {}, method = 'POST') {
    return this.call(this.at(path), { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  async send(text: string, body: Doc = {}) {
    const response = await this.post('/api/studio/messages', { text, ...body });
    expect(response.status).toBe(200);
    return (await response.json()) as Doc;
  }

  received(method: string, titles = false): Doc[] {
    const lines = existsSync(this.log) ? readFileSync(this.log, 'utf8').split('\n').filter(Boolean) : [];
    const found = lines.map((l) => JSON.parse(l)).filter((m) => m.method === method).map((m) => m.params);
    return found.filter((p) => titles || !(p.ephemeral || p.outputSchema));
  }

  async history(thread: string, until: (h: Doc) => boolean): Promise<Doc> {
    let history: Doc = {};
    for (let i = 0; i < 100; i++) {
      history = await this.get(`/api/studio/threads/${thread}`);
      if (until(history)) return history;
      await Bun.sleep(50);
    }
    throw new Error(`Studio thread never reached the expected state: ${JSON.stringify(history)}`);
  }

  async named(thread: string): Promise<string> {
    for (let i = 0; i < 100; i++) {
      const found = ((await this.get('/api/studio')).threads as Doc[]).find((t) => t.id === thread);
      if (found?.name) return found.name;
      await Bun.sleep(50);
    }
    throw new Error('The chat was never named');
  }

  async close() {
    await this.server?.close();
    await this.studio?.close();
  }
}

const replies = (history: Doc) => (history.turns as Doc[]).flatMap((t) => (t.items as Doc[]).filter((i) => i.type === 'agentMessage').map((i) => i.text));

let open: Harness | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
  TIMEOUTS.stop = 10;
  TIMEOUTS.idle = 600;
});
const harness = async (mode: string[] = [], windows = false) => (open = await new Harness().open(mode, windows));

describe('Studio', () => {
  test('a message starts a course thread that writes only inside the library', async () => {
    const h = await harness();
    const sent = await h.send('Add the new problem set');
    expect(sent.steered).toBe(false);
    const history = await h.history(sent.thread, (x) => JSON.stringify(replies(x)) === '["done"]');
    expect(history.turns[0].items[0].content[0].text).toBe('Add the new problem set');
    const started = h.received('thread/start')[0];
    expect([started.sandbox, started.approvalPolicy, started.ephemeral]).toEqual(['workspace-write', 'on-request', false]);
    expect(started.developerInstructions).toContain('Throughline Studio');
    expect(started.developerInstructions).toContain('never run `throughline open`');
    expect(started.developerInstructions).toContain(`with the course in ${resolve(h.course)} open`);
    expect(started.config['features.default_mode_request_user_input']).toBe(true);
    const turn = h.received('turn/start')[0];
    expect(turn.approvalPolicy).toBe('on-request');
    expect(turn.sandboxPolicy.writableRoots).toEqual([resolve(h.library)]);
    expect(turn.sandboxPolicy.networkAccess).toBe(false);
    const view = await h.get('/api/studio');
    expect(view.available).toBe(true);
    expect(view.threads.map((t: Doc) => t.id)).toEqual([sent.thread]);
    expect(view.threads[0].preview).toBe('Add the new problem set');
  }, 20000);

  test('full access drops the sandbox and the prompts from the next turn', async () => {
    const h = await harness();
    const { thread } = await h.send('first');
    await h.history(thread, (x) => replies(x)[0] === 'done' && !x.active_turn);
    const access = await (await h.post('/api/studio/access', { full_access: true }, 'PUT')).json();
    expect(access).toEqual({ full_access: true, saved: true, sandbox_missing: false, setting_up: false, setup_error: null });
    await h.send('second', { thread_id: thread });
    const turn = h.received('turn/start').at(-1)!;
    expect([turn.approvalPolicy, turn.sandboxPolicy]).toEqual(['never', { type: 'dangerFullAccess' }]);
    const saved = JSON.parse(readFileSync(h.config, 'utf8'));
    expect(saved.full_access).toBe(true);
    expect(saved.courses[resolve(h.course)]).toEqual([thread]);
  }, 20000);

  test('Studio runs on its own model and effort once the learner picks them', async () => {
    const h = await harness();
    const choice = await (await h.post('/api/studio/model', { model: 'big-model', effort: 'high' }, 'PUT')).json();
    expect(choice).toEqual({ model: 'big-model', effort: 'high' });
    const { thread } = await h.send('first');
    const turn = h.received('turn/start').at(-1)!;
    expect([turn.model, turn.effort]).toEqual(['big-model', 'high']);
    expect((await h.post('/api/studio/model', { effort: 'loud' }, 'PUT')).status).toBe(409);
    await h.history(thread, (x) => !x.active_turn);
  }, 20000);

  test('an approval waits for the learner and returns their decision', async () => {
    const h = await harness();
    const { thread } = await h.send('please approve this');
    const request = (await h.history(thread, (x) => x.pending.length > 0)).pending[0];
    expect(request.method).toBe('item/commandExecution/requestApproval');
    expect(request.params.command).toBe('touch ../outside');
    expect((await h.post(`/api/studio/requests/${request.id}`, { decision: 'maybe' })).status).toBe(409);
    expect((await h.post(`/api/studio/requests/${request.id}`, { decision: 'decline' })).status).toBe(200);
    const history = await h.history(thread, (x) => replies(x).includes('decision: decline'));
    expect(history.pending).toEqual([]);
    expect((await h.post(`/api/studio/requests/${request.id}`, { decision: 'accept' })).status).toBe(404);
  }, 20000);

  test('a question from Codex is answered with the chosen options', async () => {
    const h = await harness();
    const { thread } = await h.send('ask me something');
    const request = (await h.history(thread, (x) => x.pending.length > 0)).pending[0];
    expect(request.params.questions[0].question).toBe('What for?');
    await h.post(`/api/studio/requests/${request.id}`, { answers: { goal: ['Exam'] } });
    const history = await h.history(thread, (x) => replies(x).some((r: string) => r.startsWith('answer:')));
    expect(replies(history)).toContain('answer: {"goal": {"answers": ["Exam"]}}');
  }, 20000);

  test('a message while Codex works steers the running turn, and Stop interrupts', async () => {
    const h = await harness();
    const { thread } = await h.send('wait for more');
    await h.history(thread, (x) => x.active_turn);
    const steered = await h.send('also add the solutions', { thread_id: thread });
    expect(steered.steered).toBe(true);
    expect(h.received('turn/start').length).toBe(1);
    await h.history(thread, (x) => replies(x).includes('steered: also add the solutions'));
    await h.send('wait again', { thread_id: thread });
    await h.history(thread, (x) => x.active_turn);
    expect(await (await h.post(`/api/studio/threads/${thread}/interrupt`)).json()).toEqual({ thread });
    const history = await h.history(thread, (x) => !x.active_turn);
    expect(history.turns.at(-1).status).toBe('interrupted');
  }, 20000);

  test('Stop restarts a Codex that stopped answering, and one that never ends the turn', async () => {
    const h = await harness();
    TIMEOUTS.stop = 0.5;
    for (const text of ['go silent', 'ignore stop']) {
      const { thread } = await h.send(text);
      for (let i = 0; i < 100 && JSON.stringify((await h.get('/api/studio/activity')).running) !== JSON.stringify([thread]); i++) await Bun.sleep(50);
      const stopped = await (await h.post(`/api/studio/threads/${thread}/interrupt`)).json();
      expect([text, stopped]).toEqual([text, { thread, restarted: true }]);
      expect((await h.get('/api/studio/activity')).running).toEqual([]);
      const fresh = (await h.send('carry on')).thread;
      expect(replies(await h.history(fresh, (x) => replies(x).length > 0))).toEqual(['done']);
    }
  }, 20000);

  test('a Codex that updated itself since Studio started it is started again from its new copy (#270)', async () => {
    // The Codex desktop app puts each version in its own folder and deletes the old one on update; a session started
    // from it still answers chat but cannot run commands. A script in its own folder stands in for that executable.
    const h = new Harness();
    const script = (folder: string) => {
      mkdirSync(folder, { recursive: true });
      const exe = join(folder, 'codex');
      writeFileSync(exe, `#!/bin/sh\nexec bun ${JSON.stringify(FAKE)} ${JSON.stringify(h.log)} "$@"\n`, { mode: 0o755 });
      return exe;
    };
    const old = join(h.root, 'Codex_1');
    let installed = script(old);
    open = await h.open([], false, () => [installed]);
    const { thread } = await h.send('hello');
    await h.history(thread, (x) => replies(x).length > 0);
    expect(h.received('initialize').length).toBe(1);
    // A message while the old copy is still there keeps the session.
    await h.history((await h.send('again', { thread_id: thread })).thread, (x) => replies(x).length > 1);
    expect(h.received('initialize').length).toBe(1);
    // The update: the old version's folder is gone. The next message starts Codex again, and the chat carries on.
    installed = script(join(h.root, 'Codex_2'));
    rmSync(old, { recursive: true, force: true });
    const next = await h.send('carry on', { thread_id: thread });
    expect(next.thread).toBe(thread);
    expect(h.received('initialize').length).toBe(2);
    expect(h.received('thread/resume').at(-1)!.threadId).toBe(thread);
    expect(replies(await h.history(thread, (x) => replies(x).length > 0))).toEqual(['done']);
  }, 20000);

  test('an idle Codex is closed quietly and started again by the next message', async () => {
    const h = await harness();
    TIMEOUTS.idle = 0.3;
    const events: Doc[] = [];
    h.studio.subscribe((e) => events.push(e));
    const { thread } = await h.send('hello');
    await h.history(thread, (x) => replies(x).length > 0);
    for (let i = 0; i < 40 && !events.some((e) => e.method === 'studio/closed'); i++) await Bun.sleep(50);
    expect(events.filter((e) => e.method === 'studio/closed').map((e) => e.params)).toEqual([{ restarted: false, idle: true }]);
    TIMEOUTS.idle = 600;
    const again = await h.send('carry on', { thread_id: thread });
    expect(again.thread).toBe(thread);
    expect(h.received('initialize').length).toBe(2);
    expect(replies(await h.history(thread, (x) => replies(x).length > 0))).toEqual(['done']);
  }, 20000);

  /** The session forgets it loaded the chat, as after Throughline restarts, while the fake Codex still has it saved. */
  const unload = (h: Harness) => (h.studio as unknown as { owned: Set<string> }).owned.clear();

  test('a chat open in the Codex app can be read and renamed here, and says why it takes no message', async () => {
    const h = await harness();
    const { thread } = await h.send('hello');
    await h.history(thread, (x) => replies(x).length > 0 && !x.active_turn);
    await h.named(thread);
    unload(h);
    writeFileSync(join(h.root, 'held'), thread);
    const read = await h.call(h.at(`/api/studio/threads/${thread}`));
    expect(read.status).toBe(200);
    expect(replies((await read.json()) as Doc)).toEqual(['done']);
    expect(h.received('thread/resume')).toEqual([]);
    expect((await h.post(`/api/studio/threads/${thread}`, { name: 'Mine' }, 'PUT')).status).toBe(200);
    for (const refused of [await h.post('/api/studio/messages', { text: 'more', thread_id: thread }), await h.post(`/api/studio/threads/${thread}`, {}, 'DELETE')]) {
      const { error } = (await refused.json()) as Doc;
      expect([refused.status, error.code]).toEqual([409, 'studio_chat_held']);
      expect(error.message).toContain('Codex app');
    }
    expect((await h.get('/api/studio')).threads.map((t: Doc) => [t.id, t.name])).toEqual([[thread, 'Mine']]);
    // Once the Codex app lets go of it, the chat carries on here.
    rmSync(join(h.root, 'held'));
    expect((await h.send('more', { thread_id: thread })).thread).toBe(thread);
    expect(h.received('thread/resume').at(-1)!.threadId).toBe(thread);
  }, 20000);

  test("chats are listed from Codex's index; every saved session is read only for a chat it lacks, and once", async () => {
    const h = await harness();
    const { thread } = await h.send('hello');
    await h.history(thread, (x) => replies(x).length > 0 && !x.active_turn);
    await h.named(thread);
    const scans = () => h.received('thread/list').filter((p) => !p.useStateDbOnly).length;
    unload(h);
    expect((await h.get('/api/studio')).threads.length).toBe(1);
    expect(scans()).toBe(0);
    writeFileSync(join(h.root, 'unindexed'), thread);
    expect((await h.get('/api/studio')).threads.length).toBe(1);
    expect(scans()).toBe(1);
    // A chat Codex no longer lists at all, such as one archived in the Codex app, is looked for once.
    h.studio['record'](resolve(h.course), 'gone');
    rmSync(join(h.root, 'unindexed'));
    for (let i = 0; i < 3; i++) expect((await h.get('/api/studio')).threads.map((t: Doc) => t.id)).toEqual([thread]);
    expect(scans()).toBe(2);
  }, 20000);

  test('a new chat is titled from its first message on a side thread never saved', async () => {
    const h = await harness();
    const { thread } = await h.send('$throughline add a chapter on interference please', { context: 'Chapter 2' });
    expect(await h.named(thread)).toBe('Title: add a chapter');
    const side = h.received('thread/start', true).at(-1)!;
    expect([side.ephemeral, side.sandbox, side.approvalPolicy]).toEqual([true, 'read-only', 'never']);
    const turn = h.received('turn/start', true).at(-1)!;
    expect(turn.effort).toBe('low');
    expect(turn.input[0].text).toContain('add a chapter on interference please');
    expect(turn.input[0].text).not.toContain('Chapter 2');
    expect((await h.get('/api/studio')).threads.map((t: Doc) => t.id)).toEqual([thread]);
  }, 20000);

  test('threads can be renamed and archived', async () => {
    const h = await harness();
    const { thread } = await h.send('hello');
    await h.history(thread, (x) => replies(x).length > 0);
    await h.named(thread);
    await h.post(`/api/studio/threads/${thread}`, { name: '  Chapter 3  ' }, 'PUT');
    expect(h.received('thread/name/set').at(-1)).toEqual({ threadId: thread, name: 'Chapter 3' });
    expect(await h.named(thread)).toBe('Chapter 3');
    await h.call(h.at(`/api/studio/threads/${thread}`), { method: 'DELETE' });
    expect((await h.get('/api/studio')).threads).toEqual([]);
    expect((await h.call(h.at(`/api/studio/threads/${thread}`))).status).toBe(404);
  }, 20000);

  test("the composer lists enabled skills and course files, not the course's database or backups", async () => {
    const h = await harness();
    expect((await h.get('/api/studio/skills')).skills).toEqual([{ name: 'throughline', path: '/skills/throughline/SKILL.md', title: 'Throughline', description: 'Build a course' }]);
    const files = (await h.get('/api/studio/search?q=wav')).files;
    expect(files.map((f: Doc) => f.path)).toEqual(['inputs/waves.md', 'inputs/waves.sqlite3']);
    expect(files[0].absolute).toBe(join(resolve(h.course), 'inputs', 'waves.md'));
  });

  test("attached files are copied into the course's inputs without overwriting", async () => {
    const h = await harness();
    const upload = async (name: string, body: string) =>
      (await h.call(h.at(`/api/studio/files?name=${encodeURIComponent(name)}`), { method: 'POST', body })).json() as Promise<Doc>;
    const first = await upload('sheet.pdf', '%PDF-1');
    const second = await upload('../sheet.pdf', '%PDF-2');
    expect([first.path, second.path]).toEqual(['inputs/sheet.pdf', 'inputs/sheet (2).pdf']);
    expect(readFileSync(join(h.course, 'inputs', 'sheet (2).pdf'), 'utf8')).toBe('%PDF-2');
  });

  test('skills, files, images and a hand-off context go to Codex as their own inputs', async () => {
    const h = await harness();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(64).fill(48)]);
    const image = ((await (await h.call(h.at('/api/images'), { method: 'POST', body: png })).json()) as Doc).image;
    const text = 'Ünit $throughline add @inputs/sheet.pdf';
    const start = text.indexOf('$');
    const { thread } = await h.send(text, {
      elements: [{ start, end: start + 12 }],
      skills: [{ name: 'throughline', path: '/skills/throughline/SKILL.md' }],
      mentions: [{ name: 'sheet.pdf', path: '/c/inputs/sheet.pdf' }],
      images: [image],
      context: 'Chapter "Interference", source s1 page 4',
    });
    await h.history(thread, (x) => replies(x).length > 0);
    const sent = h.received('turn/start')[0].input;
    expect(sent[0].text_elements).toEqual([{ byteRange: { start: start + 1, end: start + 13 }, placeholder: '$throughline' }]);
    expect(sent.map((i: Doc) => i.type)).toEqual(['text', 'text', 'skill', 'mention', 'localImage']);
    expect(sent[1]).toEqual({ type: 'text', text: 'Context from Throughline: Chapter "Interference", source s1 page 4', text_elements: [] });
    expect(sent[4].path.endsWith(image)).toBe(true);
    expect((await h.post('/api/studio/messages', { text: '  ' })).status).toBe(409);
  }, 20000);

  test('activity names the threads Codex works in or waits on, without starting Codex', async () => {
    const h = await harness();
    expect(await h.get('/api/studio/activity')).toEqual({ running: [], waiting: [], chats: 0 });
    expect(existsSync(h.log)).toBe(false);
    const { thread } = await h.send('please approve this');
    await h.history(thread, (x) => x.pending.length > 0);
    const activity = await h.get('/api/studio/activity');
    expect(activity.running).toEqual([thread]);
    expect(activity.waiting.map((w: Doc) => w.method)).toEqual(['item/commandExecution/requestApproval']);
    expect(activity.chats).toBe(1);
  }, 20000);

  test('a Codex without the methods Studio needs leaves it unavailable', async () => {
    const h = await harness(['old']);
    const view = await h.get('/api/studio');
    expect(view.available).toBe(false);
    expect(view.error).toContain('newer Codex');
  }, 20000);

  test('without the Windows sandbox Studio asks before running with Full access; setting it up lets it run', async () => {
    const h = await harness(['unsandboxed-fail'], true);
    const access = await h.get('/api/studio/access');
    expect([access.full_access, access.sandbox_missing]).toEqual([false, true]);
    const refused = await h.post('/api/studio/messages', { text: 'first' });
    expect([refused.status, ((await refused.json()) as Doc).error.code]).toEqual([409, 'studio_needs_sandbox']);
    await h.post('/api/studio/sandbox');
    let after: Doc = {};
    for (let i = 0; i < 100; i++) {
      after = await h.get('/api/studio/access');
      if (after.setup_error) break;
      await Bun.sleep(50);
    }
    expect(after.setup_error).toBe('The learner declined');
    expect(h.received('windowsSandbox/setupStart').map((p) => p.mode)).toEqual(['elevated', 'unelevated']);
    await h.post('/api/studio/access', { full_access: true }, 'PUT');
    expect((await h.post('/api/studio/messages', { text: 'first' })).status).toBe(200);
  }, 20000);

  test('a library chat files itself under the course it made', async () => {
    const h = await harness();
    const library = `/api/studio?scope=library`;
    const sent = await (await h.call('/api/studio/messages?scope=library', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'make a course' }) })).json();
    const config = JSON.parse(readFileSync(h.config, 'utf8'));
    expect(config.began[sent.thread]).toEqual(['waves']);
    // A course appears with a route: the next listing files the chat under it.
    const made = join(h.library, 'optics');
    fixtureCourse(7, made);
    convert(made);
    for (let i = 0; i < 50 && ((await (await h.call('/api/studio/activity?scope=library')).json()) as Doc).running.length; i++) await Bun.sleep(50);
    await (await h.call(library)).json();
    expect(JSON.parse(readFileSync(h.config, 'utf8')).courses[resolve(made)]).toEqual([sent.thread]);
  }, 20000);

  const library = (h: Harness, path: string, body: Doc) =>
    h.call(`${path}?scope=library`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const idle = async (h: Harness) => {
    for (let i = 0; i < 50 && h.studio.making().length; i++) await Bun.sleep(50);
  };

  test("a library chat is not a course's: the course neither lists, reads, stops nor continues it", async () => {
    const h = await harness();
    const { thread } = await (await library(h, '/api/studio/messages', { text: 'wait for me' })).json();
    expect((await h.get('/api/studio')).threads).toEqual([]);
    expect((await h.get('/api/studio/activity')).running).toEqual([]);
    expect((await h.call(h.at(`/api/studio/threads/${thread}`))).status).toBe(404);
    expect((await h.post(`/api/studio/threads/${thread}/interrupt`)).status).toBe(404);
    expect((await h.post('/api/studio/messages', { text: 'more', thread_id: thread })).status).toBe(404);
    expect(JSON.parse(readFileSync(h.config, 'utf8')).courses).toEqual({ library: [thread] });
    expect((await library(h, `/api/studio/threads/${thread}/interrupt`, {})).status).toBe(200);
  }, 20000);

  test('library chats side by side: a course goes to the chat that made it, and one imported goes to none', async () => {
    const h = await harness();
    const start = async (text: string) => (await (await library(h, '/api/studio/messages', { text })).json()).thread as string;
    const first = await start('one course');
    const second = await start('another course');
    await idle(h);
    const add = (name: string) => {
      fixtureCourse(7, join(h.library, name));
      convert(join(h.library, name));
    };
    const filed = () => JSON.parse(readFileSync(h.config, 'utf8')).courses as Record<string, string[]>;
    add('imported');
    h.studio.arrived('imported');
    h.studio.settle();
    expect(filed().library.toSorted()).toEqual([first, second].toSorted());
    // Which chat made it is not known: neither moves by itself.
    add('optics');
    h.studio.settle();
    expect(h.studio.makers('optics').toSorted()).toEqual([first, second].toSorted());
    expect(filed().library).toHaveLength(2);
    // A command of the second chat names it; one on a course whose name only contains its name does not count.
    const say = (h.studio as unknown as { message(m: unknown): void }).message.bind(h.studio);
    for (const id of [first, second]) (h.studio.active as Map<string, string>).set(id, 'u');
    say({ method: 'item/completed', params: { threadId: first, turnId: 'u', item: { type: 'commandExecution', id: 'w', command: 'throughline --workspace optics-2' } } });
    expect(h.studio.makers('optics')).toHaveLength(2);
    say({ method: 'item/completed', params: { threadId: second, turnId: 'u', item: { type: 'commandExecution', id: 'x', command: 'throughline --workspace "C:\\Library\\optics"' } } });
    h.studio.active.clear();
    h.studio.settle();
    expect(filed()[resolve(h.library, 'optics')]).toEqual([second]);
    expect(filed().library).toEqual([first]);
    expect(h.studio.makers('optics')).toEqual([second]);
  }, 20000);

  test('a chat asked to build a course that has no route yet is the one making it', async () => {
    const h = await harness();
    await execute(join(h.library, 'optics'), { op: 'course.init', title: 'Optics' });
    const { thread } = await (await library(h, '/api/studio/messages', { text: 'Build the route for the course optics, not waves' })).json();
    expect(h.studio.makers('optics')).toEqual([thread]);
    expect(h.studio.makers('waves')).toEqual([]);
  }, 20000);

  test('unscoped /api/studio falls back to the active course when the deployment has one', async () => {
    const h = await harness();
    await h.send('In waves');
    expect((await h.call('/api/studio')).status).toBe(404);
    h.courses.active = resolve(h.course);
    const view = (await (await h.call('/api/studio')).json()) as Doc;
    expect(view.threads).toHaveLength(1);
  }, 20000);
});

describe('Studio uploads and inputs', () => {
  test('a refused upload removes only its own file', async () => {
    const course = tempDir();
    LIMITS.upload = 3;
    try {
      const body = new Response('1234').body;
      await expect(Studio.upload(course, 'big.pdf', body)).rejects.toBeInstanceOf(StudioError);
    } finally {
      LIMITS.upload = 200 * 1024 * 1024;
    }
    expect(readdirSync(join(course, 'inputs'))).toEqual([]);
  }, 20000);

  test('an upload of a taken name takes the next and keeps the other file', async () => {
    const course = tempDir();
    mkdirSync(join(course, 'inputs'));
    writeFileSync(join(course, 'inputs', 'notes.pdf'), 'theirs');
    const uploaded = await Studio.upload(course, 'notes.pdf', new Response('mine').body);
    expect(uploaded.path).toBe('inputs/notes (2).pdf');
    expect(readFileSync(join(course, 'inputs', 'notes.pdf'), 'utf8')).toBe('theirs');
  }, 20000);

  test('spans are counted in UTF-8 bytes and out-of-range spans dropped; an image alone has no text', () => {
    expect(messageInput('数学 $s', [{ start: 3, end: 5 }, { start: 4, end: 99 }])[0].text_elements).toEqual([{ byteRange: { start: 7, end: 9 }, placeholder: '$s' }]);
    expect(messageInput(' ', [], [], [], ['/a.png'])).toEqual([{ type: 'localImage', path: '/a.png' }]);
  });
});

describe('Studio for a reader', () => {
  test('a course offered read-only lists its chats but takes no message, rename or archive', async () => {
    const h = await harness();
    await h.send('Hello');
    h.offers.offer = async () => ({ library: false, learn: false });
    expect((await h.get('/api/studio')).threads.length).toBe(1);
    const refused = await h.post('/api/studio/messages', { text: 'Again' });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as Doc).error.code).toBe('read_only');
    const thread = (await h.get('/api/studio')).threads[0].id;
    expect(((await (await h.post(`/api/studio/threads/${thread}`, { name: 'x' }, 'PUT')).json()) as Doc).error.code).toBe('read_only');
  });
});
