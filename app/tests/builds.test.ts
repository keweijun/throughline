// Chapter builds in the background (core/studio/builds.ts): the build prompt compared with the Python app's for the same
// course state, and a whole build through the server with a scripted model reply.
import { describe, expect, test } from 'bun:test';
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { convert } from '../core/convert/convert';
import { Course } from '../core/course/course';
import { Teacher } from '../core/teach/teacher';
import { ChapterBuilds } from '../core/studio/builds';
import { CourseServer } from '../core/server/server';
import { FolderCourses, localSeams } from '../local/seams';
import type { ModelAccess, Prompt, RunOptions } from '../core/model/runner';
import type { Doc } from '../core/db/record';
import { fixtureCourse, tempDir } from './fixtures';
import { hasPython, runPython } from './ops';

/** The fixture course with a later chapter outlined, its build requested and begun, and its turn started, all by the
 * Python app's operations, so both apps start from the same state. */
function outlined(): string {
  const folder = fixtureCourse(7);
  const [plan] = runPython(folder, [{ op: 'curriculum.view' }]) as { ok: Doc }[];
  const chapters = (plan.ok.chapters as Doc[]).map((c) => ({ id: c.id }));
  const route = plan.ok.route as string[];
  const results = runPython(folder, [
    { op: 'curriculum.outline', chapters: [...chapters, { id: 'later', title: 'Interference "patterns"', summary: 'Two slits' }] },
    { op: 'course.profile.save', profile: { goal: 'Exam', depth: 'rigorous', prerequisites: [] } },
    { op: 'chapter_build.request', chapter_id: 'later' },
    { op: 'chapter_build.begin', chapter_id: 'later', turn_id: 'build-1' },
    { op: 'stream.start', id: 'build-1', concept_id: route.at(-1), channel: 'build', record_user: false, prompt: 'Internal chapter build task: build the outlined chapter from the course sources and return its sections and coverage as JSON.' },
  ]);
  for (const r of results) if (!('ok' in r)) throw new Error(JSON.stringify(r));
  return folder;
}

class Reply implements ModelAccess {
  prompts: Prompt[] = [];
  constructor(private replies: string[]) {}
  runner() {
    return { run: (p: Prompt, o: RunOptions) => this.run(p, o) };
  }
  async run(prompt: Prompt, { emit }: RunOptions) {
    this.prompts.push(prompt);
    const text = this.replies.shift() ?? '{}';
    emit({ kind: 'delta', text });
    emit({ kind: 'final', text });
    emit({ kind: 'complete' });
  }
}

describe('chapter builds', () => {
  test.skipIf(!hasPython)('send the same build prompt as the Python app for the same course state', async () => {
    const pristine = outlined();
    const copy = join(tempDir(), 'course');
    cpSync(pristine, copy, { recursive: true });
    const [expected] = runPython(copy, [{ op: 'test.build_prompt', turn_id: 'build-1' }]) as { ok: string }[];
    convert(pristine);
    const course = new Course('test', pristine);
    const teacher = new Teacher(course, new Reply([]));
    const builds = new ChapterBuilds(teacher);
    const turn = course.read((r) => r.turnWithSnapshots('build-1'))!;
    const prompt = (builds as unknown as { prompt(t: Doc): Prompt }).prompt(turn);
    expect(prompt.text()).toBe(expected.ok);
    expect(prompt.text()).toContain('Interference \\"patterns\\"');
    await teacher.close();
    course.close();
  }, 60000);

  test('a requested chapter builds in the background, retries once with the error, and is saved', async () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const model = new Reply([]);
    const server = new CourseServer(localSeams(new FolderCourses([folder]), model));
    server.backgroundBuilds = false;
    const call = (path: string, init?: RequestInit) => server.app.fetch(new Request('http://127.0.0.1' + path, init));
    const key = ((await (await call('/api/session')).json()) as { courses: { key: string }[] }).courses[0].key;
    const base = `/api/courses/${key}`;
    // Outline a later chapter (as Codex would through the command), then ask for its build from the page.
    const open = (server as unknown as { open: Map<string, { course: Course; builds: ChapterBuilds; teacher: Teacher }> }).open;
    const { executeOn } = await import('../core/ops/registry');
    await call(`${base}/live`);
    const { course, builds, teacher } = [...open.values()][0];
    const plan = (await executeOn(course, { op: 'curriculum.view' })) as Doc;
    await executeOn(course, { op: 'curriculum.outline', chapters: [...(plan.chapters as Doc[]).map((c) => ({ id: c.id })), { id: 'later', title: 'Interference' }] });
    const asked = await call(`${base}/chapters/later/build`, { method: 'POST' });
    expect(asked.status).toBe(200);
    expect(((await asked.json()) as { result: { build: Doc } }).result.build.status).toBe('queued');

    // The first reply reuses an existing id: rejected, queued again with the error; the second is saved.
    const good = JSON.stringify({
      concepts: [{ id: 'two-slits', title: 'Two slits', core_question: 'Why fringes?', objective: 'Predict fringes', prerequisites: ['paths'], links: [{ source_id: 'src-346f29b1daedff63a34f40bb', revision: '363a18ff401bcf835bdf439f1d8372e9245ab8e8fcbec5a2f941d2a8789e7645', unit_id: 'line-2' }] }],
      coverage: [],
      summary: 'Fringes from two paths',
    });
    (model as unknown as { replies: string[] }).replies.push(JSON.stringify({ concepts: [{ id: 'paths', core_question: 'x', objective: 'y' }] }), good);
    expect((await builds.schedule()).started).toBe(true);
    await teacher.idle();
    await Bun.sleep(50);
    let state = ((await executeOn(course, { op: 'chapter_build.list' })) as Doc).builds as Doc[];
    expect(state[0].status).toBe('queued');
    expect((state[0].retry as Doc).error).toContain('already exists');
    expect((await builds.schedule()).started).toBe(true);
    await teacher.idle();
    await Bun.sleep(50);
    state = ((await executeOn(course, { op: 'chapter_build.list' })) as Doc).builds as Doc[];
    expect(state[0].status).toBe('done');
    expect(model.prompts[1].text()).toContain('Your previous reply could not be saved');
    expect(course.plan().chapters.find((c) => c.id === 'later')!.concept_ids).toEqual(['two-slits']);
    // The page sees the new section in its live copy.
    const live = (await (await call(`${base}/live`)).json()) as { tables: Record<string, { rows: unknown[][] }> };
    expect(live.tables.sections.rows.some((r) => r.includes('two-slits'))).toBe(true);
    await server.close();
  }, 30000);
});
