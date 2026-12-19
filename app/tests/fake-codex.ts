// A fake Codex App Server for tests: `bun tests/fake-codex.ts`, scripted by environment variables.
//   FAKE_CODEX_REPLY  the final answer text (default "Hello lesson."), streamed as several deltas
//   FAKE_CODEX_MODE   ok (default) | fail (turn fails with FAKE_CODEX_ERROR_INFO) | silent (turn/start answered, then
//                     nothing until turn/interrupt) | revert-unsupported (thread/revert is -32601) | lost (a saved thread
//                     cannot be unarchived or resumed) | request (asks the client something before the turn ends)
//   FAKE_CODEX_LOG    a folder that gets one JSON file per call, [method, params], and one per reply to a request of ours
// Each call is its own file: a turn and a background thread sweep run servers at once.
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const mode = process.env.FAKE_CODEX_MODE || 'ok';
const reply = process.env.FAKE_CODEX_REPLY ?? 'Hello lesson.';
const logDir = process.env.FAKE_CODEX_LOG;
let calls = 0;

function record(entry: unknown) {
  if (!logDir) return;
  mkdirSync(logDir, { recursive: true });
  calls += 1;
  const at = String(Math.round((performance.timeOrigin + performance.now()) * 1e6)).padStart(20, '0'); // wall clock: files sort across processes
  const name = join(logDir, `${at}-${process.pid}-${String(calls).padStart(6, '0')}`);
  writeFileSync(name + '.tmp', JSON.stringify(entry));
  renameSync(name + '.tmp', name + '.json');
}

const out = (value: unknown) => process.stdout.write(JSON.stringify(value) + '\n');
const lost = { code: -32600, message: 'no rollout' };
let threads = 0;

function turn(id: unknown, t: string) {
  out({ id, result: { turn: { id: 'u' } } });
  if (mode === 'silent') return;
  const at = { threadId: t, turnId: 'u' };
  out({ method: 'turn/started', params: { threadId: t, turn: { id: 'u' } } });
  out({ method: 'item/started', params: { ...at, item: { id: 'c', type: 'agentMessage', phase: 'commentary' } } });
  out({ method: 'item/agentMessage/delta', params: { ...at, itemId: 'c', delta: 'Not a lesson' } });
  if (mode === 'request') out({ id: 'ask-1', method: 'item/tool/requestUserInput', params: { ...at, questions: [] } });
  if (mode === 'fail') {
    const info = process.env.FAKE_CODEX_ERROR_INFO || 'usageLimitExceeded';
    out({ method: 'error', params: { ...at, error: { message: 'earlier trouble' } } });
    out({ method: 'turn/completed', params: { threadId: t, turn: { id: 'u', status: 'failed', error: { message: 'You hit your limit', codexErrorInfo: info } } } });
    return;
  }
  out({ method: 'thread/tokenUsage/updated', params: { ...at, tokenUsage: { last: { inputTokens: 100, cachedInputTokens: 60, outputTokens: 5, totalTokens: 105 }, total: {} } } });
  out({ method: 'item/started', params: { ...at, item: { id: 'a', type: 'agentMessage', phase: 'final_answer' } } });
  const third = Math.ceil(reply.length / 3);
  for (let i = 0; i < reply.length; i += third)
    out({ method: 'item/agentMessage/delta', params: { ...at, itemId: 'a', delta: reply.slice(i, i + third) } });
  out({ method: 'thread/tokenUsage/updated', params: { ...at, tokenUsage: { last: { inputTokens: 120, cachedInputTokens: 100, outputTokens: 9, totalTokens: 129 }, total: {} } } });
  out({ method: 'item/completed', params: { ...at, item: { id: 'a', type: 'agentMessage', phase: 'final_answer', text: reply } } });
  out({ method: 'turn/completed', params: { threadId: t, turn: { id: 'u', status: 'completed' } } });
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
    const r = JSON.parse(line);
    const { method: m, id: i } = r;
    const p = r.params ?? {};
    if (m) record([m, p]);
    else record(['reply', r]);
    if (m === 'initialize') out({ id: i, result: {} });
    if (m === 'thread/list')
      out({
        id: i,
        result: {
          data: p.archived
            ? [
                { id: 'old', originator: 'throughline', createdAt: 0 },
                { id: 'older', originator: 'guided_learning', createdAt: 0 },
                { id: 'theirs', originator: 'codex_cli_rs', createdAt: 0 },
              ]
            : [],
        },
      });
    if (m === 'thread/delete' || m === 'thread/archive') out({ id: i, result: {} });
    if (m === 'thread/unarchive') out(mode === 'lost' ? { id: i, error: lost } : { id: i, result: {} });
    if (m === 'thread/start') out({ id: i, result: { thread: { id: `t${++threads}` } } });
    if (m === 'thread/resume') out(mode === 'lost' ? { id: i, error: lost } : { id: i, result: { thread: { id: p.threadId } } });
    if (m === 'thread/revert')
      out(mode === 'revert-unsupported' ? { id: i, error: { code: -32601, message: 'unknown method' } } : { id: i, result: {} });
    if (m === 'turn/start') turn(i, p.threadId);
    if (m === 'turn/interrupt') {
      out({ id: i, result: {} });
      out({ method: 'turn/completed', params: { threadId: p.threadId, turn: { id: p.turnId, status: 'interrupted' } } });
    }
  }
}
