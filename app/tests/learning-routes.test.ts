// The learner's actions beyond a lesson, over HTTP: each route reaches its feature and answers {result, seq}.
import { describe, expect, test } from 'bun:test';
import { convert } from '../core/convert/convert';
import { CourseServer } from '../core/server/server';
import { FolderCourses, localSeams } from '../local/seams';
import { fixtureCourse } from './fixtures';
import { TurnScripted } from './turns';

describe('learning routes', () => {
  test('side questions, practice, memory, annotations, drills, preferences and errors', async () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const server = new CourseServer(localSeams(new FolderCourses([folder]), new TurnScripted()));
    const call = async (method: string, path: string, body?: unknown) => {
      const response = await server.app.fetch(
        new Request('http://127.0.0.1' + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }),
      );
      return { status: response.status, json: (await response.json()) as Record<string, any> };
    };
    const session = (await call('GET', '/api/session')).json;
    const base = `/api/courses/${session.courses[0].key}`;
    const idle = async () => {
      for (const open of (server as unknown as { open: Map<string, { teacher: { idle(): Promise<void> } }> }).open.values()) await open.teacher.idle();
    };

    const asked = await call('POST', `${base}/questions`, { id: 'q1', question: 'Why?' });
    expect(asked.status).toBe(200);
    expect(asked.json.result.branch.id).toBe('q1');
    expect(typeof asked.json.seq).toBe('number');
    await idle();
    expect((await call('POST', `${base}/questions/q1/replies`, { id: 'r1', question: 'More?' })).json.result.reply.id).toBe('r1');
    await idle();
    expect((await call('POST', `${base}/questions/q1/return`)).json.result.branch.returned).toBe(true);
    expect((await call('POST', `${base}/questions/nope/choice`, { choice: 'accept' })).status).toBe(404);

    const generated = await call('POST', `${base}/practice/replace`, { concept_id: 'states' });
    expect(generated.json.result.created).toBe(true);
    await idle();
    expect((await call('POST', `${base}/practice/tasks/nope/hint`)).json.error.code).toBe('unknown_exercise');

    const memory = await call('POST', `${base}/memory`, { id: 'm1', text: 'Keep examples short', concept_id: 'states' });
    expect(memory.json.result.request.id).toBe('m1');
    await idle();

    const note = await call('POST', `${base}/annotations`, { id: 'a1', kind: 'bookmark', concept_id: 'states' });
    expect(note.json.result.annotation.id).toBe('a1');
    expect((await call('POST', `${base}/annotations`, { id: 'a1', kind: 'bookmark', concept_id: 'states' })).json.error.code).toBe('annotation_exists');
    expect((await call('DELETE', `${base}/annotations/a1`)).json.result.deleted).toBe('a1');

    const drill = await call('POST', `${base}/drills`, { id: 'd1' });
    expect(drill.json.result.session.id).toBe('d1');
    await idle();

    expect((await call('PUT', `${base}/preferences`, { language: 'zh-CN' })).json.result.preferences.language).toBe('zh-CN');
    expect((await call('POST', `${base}/turns/nope/resume`, { request_id: 'x' })).status).toBe(404);
    await server.close();
  }, 30000);
});
