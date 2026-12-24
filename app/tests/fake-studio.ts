// A scripted `codex app-server` for Studio tests (tests/fake_studio_server.py, ported): `bun fake-studio.ts <log> [old|unsandboxed|unsandboxed-fail]`.
//
// It logs every message it receives to <log> as JSON lines. A turn's text picks its script: "approve" asks to run a
// command and replies with the learner's decision, "ask" asks a question and replies with the answer, "wait" keeps
// running until it is steered or interrupted, "busy" works through a long turn with lots of output until the test ends
// it, "go silent" starts a turn and then stops answering anything, "ignore stop"
// keeps running and answers `turn/interrupt` without ever ending the turn, "interview" asks two questions in its answer,
// "intake" asks three the same way and works on, before and after they are answered, until it is stopped, as Codex does,
// "one step fails" runs three steps through PowerShell, of which the first fails, and works on until it is stopped,
// "links" answers with links to files; anything else replies "done". A turn with an output schema writes a chat's title
// from the first words of its prompt. Thread ids in a file `held` beside the log are open in another Codex, which alone
// may write to them; those in `unindexed` are missing from Codex's index of its threads. With `old` it lacks `turn/steer`, as an older Codex would.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [logPath, mode = ''] = process.argv.slice(2);
const old = mode === 'old';
let sandbox = mode.startsWith('unsandboxed') ? mode : 'ready';
type Doc = Record<string, any>;
const threads: Record<string, Doc> = {};
const turns: Record<string, Doc> = {};
const stubborn = new Set<string>();
const waiting = new Map<number, [string, string, string]>();
let asked = 900;
let silent = false;

const send = (message: Doc) => process.stdout.write(JSON.stringify(message) + '\n');
const note = (method: string, params: Doc) => send({ method, params });
const now = () => Date.now() / 1000;
const named = (file: string, tid: string) => {
  const path = join(dirname(logPath), file);
  return existsSync(path) && readFileSync(path, 'utf8').split('\n').includes(tid);
};

function thread(tid: string, extra: Doc = {}) {
  return { id: tid, name: null, preview: '', createdAt: 1, updatedAt: Math.floor(now()), status: { type: 'idle' }, turns: [], ...(threads[tid] ?? {}), ...extra };
}

function message(tid: string, turn: string, text: string, item = 'm') {
  const entry = { type: 'agentMessage', id: `${turn}-${item}`, text: '', phase: 'final_answer' };
  note('item/started', { threadId: tid, turnId: turn, item: entry });
  note('item/agentMessage/delta', { threadId: tid, turnId: turn, itemId: entry.id, delta: text });
  note('item/completed', { threadId: tid, turnId: turn, item: { ...entry, text } });
  turns[turn].items.push({ ...entry, text });
}

/** A long turn as Codex works through a big request: commentary, reasoning, reads, searches and commands with long
 * output, streamed in small pieces; then a command that prints a line every 50 ms until the test creates
 * `busy.release` beside the log, and the answer. Yields during the wait so `thread/turns/list` and title turns are
 * answered while it runs, as real Codex does. */
async function busy(tid: string, turn: string, steps: number) {
  const item = (entry: Doc, deltas: string[] = [], method = '', key = 'delta') => {
    note('item/started', { threadId: tid, turnId: turn, item: 'status' in entry ? { ...entry, status: 'inProgress' } : entry });
    for (const delta of deltas) note(method, { threadId: tid, turnId: turn, itemId: entry.id, [key]: delta });
    note('item/completed', { threadId: tid, turnId: turn, item: entry });
    turns[turn].items.push(entry);
  };
  for (let n = 0; n < steps; n++) {
    item({ type: 'agentMessage', id: `${turn}-c${n}`, text: `Looking at part ${n}.`, phase: 'commentary' });
    item({ type: 'reasoning', id: `${turn}-r${n}`, summary: [`Part ${n} needs a check.`], content: [] });
    const looks: [string, Doc][] = [
      ['read', { name: `notes${n}.md`, path: `inputs/notes${n}.md` }],
      ['search', { query: `term${n}`, path: 'inputs' }],
    ];
    looks.forEach(([kind, extra], k) =>
      item({
        type: 'commandExecution',
        id: `${turn}-x${n}-${k}`,
        command: `/bin/zsh -lc 'look ${n} ${k}'`,
        cwd: '.',
        status: 'completed',
        commandActions: [{ type: kind, command: `look ${n} ${k}`, ...extra }],
        aggregatedOutput: 'line\n'.repeat(50),
        exitCode: 0,
      }),
    );
    const output = Array.from({ length: 400 }, (_, i) => `output ${n} line ${i} ` + 'x'.repeat(60) + '\n');
    const chunks: string[] = [];
    for (let i = 0; i < output.length; i += 20) chunks.push(output.slice(i, i + 20).join(''));
    item(
      {
        type: 'commandExecution',
        id: `${turn}-run${n}`,
        command: `/bin/zsh -lc 'python build.py ${n}'`,
        cwd: '.',
        status: 'completed',
        commandActions: [{ type: 'unknown', command: `python build.py ${n}` }],
        aggregatedOutput: output.join(''),
        exitCode: 0,
      },
      chunks,
      'item/commandExecution/outputDelta',
    );
  }
  const release = join(dirname(logPath), 'busy.release');
  const watch: Doc = { type: 'commandExecution', id: `${turn}-watch`, command: "/bin/zsh -lc 'python build.py --watch'", cwd: '.', status: 'inProgress', commandActions: [{ type: 'unknown', command: 'python build.py --watch' }], aggregatedOutput: '', exitCode: null };
  turns[turn].items.push(watch);
  note('item/started', { threadId: tid, turnId: turn, item: { ...watch } });
  const printed: string[] = [];
  while (!existsSync(release)) {
    printed.push(`watching line ${printed.length} ` + 'x'.repeat(60) + '\n');
    watch.aggregatedOutput = printed.join('');
    note('item/commandExecution/outputDelta', { threadId: tid, turnId: turn, itemId: watch.id, delta: printed.at(-1) });
    await new Promise((done) => setTimeout(done, 50));
  }
  watch.status = 'completed';
  watch.exitCode = 0;
  watch.aggregatedOutput = printed.join('');
  note('item/completed', { threadId: tid, turnId: turn, item: { ...watch } });
  message(tid, turn, 'All parts are built.');
  finish(tid, turn);
}

function finish(tid: string, turn: string, status = 'completed') {
  turns[turn].status = status;
  turns[turn].completedAt = now();
  turns[turn].durationMs = Math.floor((turns[turn].completedAt - turns[turn].startedAt) * 1000);
  note('turn/completed', { threadId: tid, turn: turns[turn] });
}

async function handle(request: Doc) {
  const { method, id: rid } = request;
  const params: Doc = request.params ?? {};
  if (method === undefined && waiting.has(rid)) {
    const [tid, turn, kind] = waiting.get(rid)!;
    waiting.delete(rid);
    const result = request.result ?? {};
    if (kind === 'approve') message(tid, turn, 'decision: ' + String(result.decision));
    else message(tid, turn, 'answer: ' + jsonDumps(sortKeys(result.answers)));
    finish(tid, turn);
    return;
  }
  if (rid === undefined || silent) return;
  let reply: Doc = {};
  if ((method === 'thread/turns/list' || method === 'turn/steer') && params.threadId === '00000000-0000-0000-0000-000000000000') {
    if (old && method === 'turn/steer') send({ id: rid, error: { code: -32601, message: 'unknown method' } });
    else send({ id: rid, error: { code: -32600, message: 'thread not found' } });
    return;
  }
  if ((method === 'thread/resume' || method === 'thread/archive') && named('held', params.threadId)) {
    send({ id: rid, error: { code: -32600, message: `thread ${params.threadId} already has an active writer` } });
    return;
  }
  if (method === 'thread/start') {
    const tid = `t${Object.keys(threads).length + 1}`;
    threads[tid] = { cwd: params.cwd, ephemeral: !!params.ephemeral };
    reply = { thread: thread(tid) };
    note('thread/started', { thread: thread(tid) });
  } else if (method === 'thread/resume') {
    // Codex keeps threads on disk; a fake started again (Studio restarting it) takes a resumed thread as known.
    threads[params.threadId] ??= { cwd: params.cwd, ephemeral: false };
    reply = { thread: thread(params.threadId) };
  } else if (method === 'thread/list') {
    reply = { data: Object.keys(threads).filter((t) => !threads[t].archived && !threads[t].ephemeral && !(params.useStateDbOnly && named('unindexed', t))).map((t) => thread(t, { preview: threads[t].preview ?? '' })) };
  } else if (method === 'thread/turns/list') {
    const mine = Object.values(turns).filter((t) => t.thread === params.threadId);
    reply = { data: mine.reverse().map(({ thread: _t, ...rest }) => rest), nextCursor: null };
  } else if (method === 'thread/name/set') {
    threads[params.threadId].name = params.name;
  } else if (method === 'thread/archive') {
    threads[params.threadId].archived = true;
  } else if (method === 'turn/start') {
    const tid = params.threadId;
    const text: string = params.input.find((i: Doc) => i.type === 'text')?.text ?? '';
    threads[tid].preview ??= text;
    const turn = `u${Object.keys(turns).length + 1}`;
    turns[turn] = { id: turn, thread: tid, items: [{ type: 'userMessage', id: turn + '-user', content: params.input }], status: 'inProgress', error: null, startedAt: now() };
    send({ id: rid, result: { turn: { id: turn, items: [], status: 'inProgress' } } });
    note('turn/started', { threadId: tid, turn: { id: turn, items: [], status: 'inProgress' } });
    note('item/started', { threadId: tid, turnId: turn, item: turns[turn].items[0] });
    note('item/completed', { threadId: tid, turnId: turn, item: turns[turn].items[0] });
    if (params.outputSchema) {
      const words = text.split('User prompt:').at(-1)!.replace('$throughline', '').split(/\s+/).filter(Boolean);
      message(tid, turn, JSON.stringify({ title: 'Title: ' + words.slice(0, 3).join(' ') }));
      finish(tid, turn);
    } else if (text.includes('<send_user_message_question_reply>')) {
      const replies = JSON.parse(text.split('\n')[1]) as Doc[];
      message(tid, turn, 'answers: ' + replies.map((r) => `${r.question}=${r.answer}`).join('; '));
      finish(tid, turn);
    } else if (text.includes('interview')) {
      const entry = {
        type: 'agentMessage',
        id: `${turn}-m`,
        phase: 'final_answer',
        text: 'A few questions first.',
        questions: [
          { title: 'What is the goal?', options: ['Exam (recommended)', 'Understand $E=mc^2$'] },
          { title: 'How deep?', options: null },
        ],
      };
      note('item/started', { threadId: tid, turnId: turn, item: { ...entry, text: '', questions: null } });
      note('item/completed', { threadId: tid, turnId: turn, item: entry });
      turns[turn].items.push(entry);
      finish(tid, turn);
    } else if (text.includes('intake')) {
      const step = (entry: Doc) => {
        note('item/completed', { threadId: tid, turnId: turn, item: entry });
        turns[turn].items.push(entry);
      };
      const read = (n: number) => step({ type: 'commandExecution', id: `${turn}-x${n}`, command: `cat chapter-${n}.md`, status: 'completed', commandActions: [{ type: 'read', command: `cat chapter-${n}.md`, name: `chapter-${n}.md`, path: `chapter-${n}.md` }], aggregatedOutput: '', exitCode: 0 });
      read(1);
      step({
        type: 'agentMessage',
        id: `${turn}-m`,
        phase: 'final_answer',
        delivery: 'async',
        text: 'Your notes cover five chapters. Three questions before I plan the course.',
        questions: [
          { title: 'How long until the exam?', options: ['About a week (recommended)', 'Two weeks or more'] },
          { title: 'How well do you know phase and oscillation graphs?', options: ['I know the basics (recommended)', 'I need them from the start'] },
          { title: 'How should lessons and practice be mixed?', options: ['A worked example, then problems (recommended)', 'Problems first'] },
        ],
      });
      read(2);
    } else if (text.includes('one step fails')) {
      const pwsh = String.raw`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command `;
      const steps: Doc[] = [
        { type: 'commandExecution', command: `${pwsh}'python check.py'`, status: 'failed', commandActions: [{ type: 'unknown', command: 'python check.py' }], aggregatedOutput: '', exitCode: 1 },
        { type: 'imageView', path: 'page.png' },
        { type: 'commandExecution', command: `${pwsh}'python build.py'`, status: 'completed', commandActions: [{ type: 'unknown', command: 'python build.py' }], aggregatedOutput: '', exitCode: 0 },
      ];
      steps.forEach((step, n) => {
        const item = { ...step, id: `${turn}-s${n}` };
        note('item/completed', { threadId: tid, turnId: turn, item });
        turns[turn].items.push(item);
      });
    } else if (text.includes('links')) {
      message(tid, turn, 'Updated [outline.md](waves/outline.md) from [the reading](waves/inputs/reading.md:3); see [Codex](https://example.com/codex) and [the top](#top).');
      finish(tid, turn);
    } else if (text.includes('approve')) {
      const ask = asked++;
      waiting.set(ask, [tid, turn, 'approve']);
      send({ id: ask, method: 'item/commandExecution/requestApproval', params: { threadId: tid, turnId: turn, itemId: 'c1', command: 'touch ../outside', reason: 'write outside' } });
    } else if (text.includes('ask')) {
      const ask = asked++;
      waiting.set(ask, [tid, turn, 'ask']);
      send({
        id: ask,
        method: 'item/tool/requestUserInput',
        params: {
          threadId: tid,
          turnId: turn,
          itemId: 'q1',
          isBlocking: true,
          questions: [{ id: 'goal', header: 'Goal', question: 'What for?', isOther: true, isSecret: false, options: [{ label: 'Exam', description: '' }] }],
        },
      });
    } else if (text.includes('busy')) {
      void busy(tid, turn, 16);
    } else if (text.includes('go silent')) {
      silent = true;
    } else if (text.includes('ignore stop')) {
      stubborn.add(turn);
    } else if (!text.includes('wait')) {
      message(tid, turn, 'done');
      finish(tid, turn);
    }
    return;
  } else if (method === 'turn/steer') {
    const turn = params.expectedTurnId;
    const text = params.input.find((i: Doc) => i.type === 'text')?.text ?? '';
    if (text.includes('<send_user_message_question_reply>')) {
      const said = { type: 'userMessage', id: `${turn}-reply`, content: params.input };
      send({ id: rid, result: { turnId: turn } });
      note('item/completed', { threadId: turns[turn].thread, turnId: turn, item: said });
      turns[turn].items.push(said);
      return;
    }
    message(turns[turn].thread, turn, 'steered: ' + text, 's');
    send({ id: rid, result: { turnId: turn } });
    finish(turns[turn].thread, turn);
    return;
  } else if (method === 'turn/interrupt') {
    send({ id: rid, result: {} });
    if (!stubborn.has(params.turnId)) finish(params.threadId, params.turnId, 'interrupted');
    return;
  } else if (method === 'skills/list') {
    reply = {
      data: [
        {
          cwd: params.cwds[0],
          errors: [],
          skills: [
            { name: 'throughline', path: '/skills/throughline/SKILL.md', description: 'Build or change a course', interface: { displayName: 'Throughline', shortDescription: 'Build a course' }, enabled: true, scope: 'user' },
            { name: 'off', path: '/skills/off/SKILL.md', description: 'Disabled', enabled: false, scope: 'user' },
          ],
        },
      ],
    };
  } else if (method === 'fuzzyFileSearch') {
    const root = params.roots[0];
    reply = {
      files: [
        { root, path: 'inputs/waves.md', file_name: 'waves.md', score: 9 },
        { root, path: 'course.sqlite3', file_name: 'course.sqlite3', score: 1 },
        { root, path: 'backups/course-format-6.sqlite3', file_name: 'course-format-6.sqlite3', score: 1 },
        { root, path: 'inputs/waves.sqlite3', file_name: 'waves.sqlite3', score: 1 },
      ],
    };
  } else if (method === 'windowsSandbox/readiness') {
    reply = { status: sandbox === 'ready' ? 'ready' : 'notConfigured' };
  } else if (method === 'windowsSandbox/setupStart') {
    send({ id: rid, result: { started: true } });
    const works = sandbox === 'unsandboxed';
    if (works) sandbox = 'ready';
    note('windowsSandbox/setupCompleted', { mode: params.mode, success: works, error: works ? null : 'The learner declined' });
    return;
  }
  send({ id: rid, result: reply });
}

/** Python's json.dumps: ", " and ": " between items. */
function jsonDumps(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(jsonDumps).join(', ') + ']';
  if (value && typeof value === 'object') return '{' + Object.entries(value).map(([k, v]) => JSON.stringify(k) + ': ' + jsonDumps(v)).join(', ') + '}';
  return JSON.stringify(value ?? null);
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, sortKeys((value as Doc)[k])]));
  return value;
}

let buffer = '';
const decoder = new TextDecoder();
for await (const chunk of Bun.stdin.stream()) {
  buffer += decoder.decode(chunk, { stream: true });
  let index: number;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    if (!line.trim()) continue;
    if (logPath) appendFileSync(logPath, line + '\n');
    await handle(JSON.parse(line));
  }
}
