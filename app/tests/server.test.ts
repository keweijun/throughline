import { describe, expect, test } from 'bun:test';
import { convert } from '../core/convert/convert';
import { CourseServer } from '../core/server/server';
import { FolderCourses, localSeams } from '../local/seams';
import { fixtureCourse } from './fixtures';
import { Scripted } from './scripted';

/** Reads SSE events from a fetch response until `stop` says enough. */
async function readEvents(response: Response, stop: (events: { event: string; data: unknown }[]) => boolean, ms = 5000) {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  const events: { event: string; data: unknown }[] = [];
  let buffer = '';
  const end = Date.now() + ms;
  while (!stop(events) && Date.now() < end) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) events.push({ event, data: JSON.parse(data) });
    }
  }
  await reader.cancel();
  return events;
}

describe('the server', () => {
  test('first load, an action confirmed by its rows on the stream, streamed text and a section body', async () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const model = new Scripted();
    const server = new CourseServer(localSeams(new FolderCourses([folder]), model));
    const call = (path: string, init?: RequestInit) => server.app.fetch(new Request('http://127.0.0.1' + path, init));
    const session = (await (await call('/api/session')).json()) as { courses: { key: string }[] };
    const base = `/api/courses/${session.courses[0].key}`;
    const live = (await (await call(`${base}/live`)).json()) as { seq: number; tables: Record<string, { columns: string[]; rows: unknown[][] }> };
    expect(live.tables.sections.rows.length).toBe(3);

    const stream = await call(`${base}/events?after=${live.seq}`);
    const answer = (await (
      await call(`${base}/lessons`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'L', kind: 'new' }) })
    ).json()) as { result: { turn: { id: string; text?: string } }; seq: number };
    expect(answer.result.turn.id).toBe('L');
    expect(answer.result.turn.text).toBeUndefined(); // texts are bodies, not part of an action's answer
    const changes = (seen: { event: string; data: unknown }[]) => seen.filter((e) => e.event === 'rows').flatMap((e) => e.data as { seq: number; table: string; row: unknown[] }[]);
    const events = await readEvents(stream, (seen) => {
      const all = changes(seen);
      return all.some((c) => c.table === 'turns' && c.row?.[2] === 'completed') && all.some((c) => c.seq >= answer.seq);
    });
    const rows = events.filter((e) => e.event === 'rows').flatMap((e) => e.data as { seq: number; table: string }[]);
    // The action's own rows came on the stream, reaching the seq its answer named, each change once.
    expect(rows.some((c) => c.table === 'lessons')).toBe(true);
    expect(Math.max(...rows.map((c) => c.seq))).toBeGreaterThanOrEqual(answer.seq);
    expect(new Set(rows.map((c) => c.seq)).size).toBe(rows.length);
    expect(events.some((e) => e.event === 'delta')).toBe(true);

    const body = (await (await call(`${base}/sections/states`)).json()) as { turns: Record<string, string>; checks: Record<string, unknown> };
    expect(body.turns.L).toContain('normalized vector');
    expect(body.turns.L).not.toContain('<lesson-step>');
    expect(Object.keys(body.checks)).toContain('L/0');

    const refused = await call(`${base}/lessons/nope/steps`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(refused.status).toBe(404);
    await server.close();
  });
});
