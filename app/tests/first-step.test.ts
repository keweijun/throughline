// The first step of a course's first lesson, written ahead of Start (ADR 0009): when it is written, what Start shows,
// what drops it, and that until it is revealed the section reads as not started.
import { describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Course, type CourseEvent } from '../core/course/course';
import { Teacher } from '../core/teach/teacher';
import { CourseServer } from '../core/server/server';
import { execute } from '../core/ops/registry';
import '../core/ops/modules';
import { FolderCourses, localSeams } from '../local/seams';
import { contents, exportCourse, importPackage, inspectPackage, oldDocuments, share } from '../local/packages';
import { readActivity } from '../local/activity';
import type { ModelAccess, ModelRunner, Prompt, RunOptions } from '../core/model/runner';
import { tempDir } from './fixtures';
import { writePdf } from './sample-pdf';

type Doc = Record<string, any>;

/** A teacher that writes half of each step, then waits for `gate` before the rest. */
class Slow implements ModelAccess, ModelRunner {
  prompts: Prompt[] = [];
  channels: string[] = [];
  small: boolean[] = [];
  images: string[][] = [];
  gate: Promise<void> | null = null;
  fails = false;
  runner(options: { small?: boolean; channel?: string }) {
    this.small.push(!!options.small);
    this.channels.push(options.channel ?? '');
    return this;
  }
  get steps() {
    return this.prompts.filter((p) => p.text().includes('This reply teaches step')).length;
  }
  async run(prompt: Prompt, { emit, signal, images = [] }: RunOptions): Promise<void> {
    this.prompts.push(prompt);
    this.images.push(images);
    if (this.fails) throw new Error('Not logged in');
    const step = /This reply teaches step (\d+)/.exec(prompt.text())?.[1];
    if (!step) return void (emit({ kind: 'final', text: 'Reply.' }), emit({ kind: 'complete' }));
    emit({ kind: 'delta', text: 'First half, ' });
    if (this.gate) await Promise.race([this.gate, new Promise((r) => signal.addEventListener('abort', r))]);
    if (signal.aborted) return;
    emit({ kind: 'delta', text: 'second half.' });
    const block = { title: `Step ${step}`, remaining: step === '1' ? [{ title: 'Adding amplitudes' }] : [] };
    emit({ kind: 'final', text: `First half, second half.\n<lesson-step>${JSON.stringify(block)}</lesson-step>` });
    emit({ kind: 'complete' });
  }
}

async function newCourse(folder = join(tempDir(), 'course')) {
  await execute(folder, { op: 'course.init', title: 'Quantum' });
  await execute(folder, { op: 'curriculum.save', route: ['paths', 'states'], coverage: [], concepts: [{ id: 'paths', title: 'Path amplitudes' }, { id: 'states', title: 'States' }] });
  return folder;
}

function openCourse(folder: string, model = new Slow()) {
  const course = new Course('test', folder);
  const teacher = new Teacher(course, model);
  teacher.settleMs = 0;
  return { folder, course, teacher, model, close: async () => (await teacher.close(), course.close()) };
}
const opened = async () => openCourse(await newCourse());

function held(model: Slow) {
  let release = () => {};
  model.gate = new Promise<void>((resolve) => (release = resolve));
  return () => (release(), (model.gate = null));
}
const until = async (check: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await Bun.sleep(10);
  }
};
const lessons = (course: Course) => course.records.lessons() as Doc[];
const statuses = (course: Course) => course.records.briefTurns().map((t) => [t.channel, t.status]);

describe("the first step of a course's first lesson, written ahead", () => {
  test('is written hidden with the main model, and Start shows it at once', async () => {
    const { folder, course, teacher, model, close } = await opened();
    const id = teacher.prepareFirst()!;
    await teacher.idle();
    expect([model.channels, model.small]).toEqual([['prepared_step'], [false]]);
    expect(model.prompts[0].request).toContain('This reply teaches step 1');
    expect(teacher.prepareFirst()).toBeNull(); // once

    // Not started anywhere: no position, taught turn, interaction, evidence, activity or lesson in the counts.
    expect(statuses(course)).toEqual([['prepared_step', 'completed']]);
    expect(course.records.setting('position')).toBeNull();
    expect(course.records.recentInteractions(8)).toEqual([]);
    expect(course.records.list('evidence')).toEqual([]);
    expect(readActivity(folder)).toEqual([]);
    expect(contents(oldDocuments(course.db)).lessons).toBe(0);
    expect(contents(share(oldDocuments(course.db), 'lessons')).lessons).toBe(0);

    const lesson = lessons(course)[0];
    const started = teacher.startLesson({ id: 'start' }) as Doc;
    expect([started.turn.id, started.turn.status, started.prepared]).toEqual([id, 'completed', true]);
    expect((teacher.startLesson({ id: 'start' }) as Doc).turn.id).toBe(id);
    expect(course.records.setting<Doc>('position')!.concept_id).toBe('paths');
    expect(course.records.interaction('stream:' + id)).toBeTruthy();
    // It is taught now: its plan is recorded, and the next step is written ahead as after any step.
    await teacher.idle();
    const after = lessons(course);
    expect(after.map((l) => l.id)).toEqual([lesson.id]);
    expect(after[0].steps.map((s: Doc) => s.title)).toEqual(['Step 1', 'Adding amplitudes']);
    expect(after[0].prepared).toBeTruthy();
    expect(model.steps).toBe(2);
    await close();
  });

  test('Start while it is being written shows what there is and streams the rest', async () => {
    const { course, teacher, model, close } = await opened();
    const release = held(model);
    const deltas: string[] = [];
    course.subscribe((e: CourseEvent) => e.type === 'delta' && deltas.push(e.text));
    const id = teacher.prepareFirst()!;
    await until(() => teacher.unstored(id).length > 0 || !!course.records.turn(id)!.text);
    expect(deltas).toEqual([]); // hidden
    const started = teacher.startLesson({ id: 'start' }) as Doc;
    expect([started.turn.id, started.turn.status]).toEqual([id, 'running']);
    release();
    await teacher.wait(id);
    expect(deltas[0]).toBe('second half.');
    expect(course.records.turn(id)!.status).toBe('completed');
    expect(course.records.interaction('stream:' + id)).toBeTruthy();
    expect(lessons(course)[0].steps[0].replied).toBe(true);
    await close();
  });

  test('a request of the learner drops it and gets its own lesson, taught as the first one', async () => {
    const { course, teacher, model, close } = await opened();
    teacher.prepareFirst();
    await teacher.idle();
    const started = teacher.startLesson({ id: 'mine', prompt: 'Only the phase' }) as Doc;
    expect(started.turn.id).toBe('mine');
    await teacher.idle();
    expect(lessons(course).map((l) => [l.id, l.request])).toEqual([['mine', 'Only the phase']]);
    expect(model.prompts[1].request).not.toContain('which they have studied before');
    await close();
  });

  test('a language change or a material change writes it again', async () => {
    const { folder, course, teacher, model, close } = await opened();
    const first = teacher.prepareFirst();
    await teacher.idle();
    teacher.learning.setPreferences({ language: 'zh-CN' });
    const second = teacher.prepareFirst()!;
    expect(second).not.toBe(first);
    await teacher.idle();
    expect(course.records.turn(second)!.language).toBe('zh-CN');
    // Codex rewrites the section from another process.
    await execute(folder, { op: 'curriculum.save', route: ['paths', 'states'], coverage: [], concepts: [{ id: 'paths', title: 'Path amplitudes', objective: 'Add them' }, { id: 'states', title: 'States' }] });
    const third = teacher.prepareFirst()!;
    expect(third).toBeTruthy();
    expect(third).not.toBe(second);
    await teacher.idle();
    expect([model.steps, lessons(course).length]).toEqual([3, 1]);
    expect(lessons(course)[0].prepared).toBe(third);
    await close();
  });

  test('Start never shows one written from other material, even before it is written again', async () => {
    const { folder, course, teacher, close } = await opened();
    teacher.prepareFirst();
    await teacher.idle();
    await execute(folder, { op: 'curriculum.save', route: ['paths', 'states'], coverage: [], concepts: [{ id: 'paths', title: 'Path amplitudes', objective: 'Add them' }, { id: 'states', title: 'States' }] });
    expect((teacher.startLesson({ id: 'start' }) as Doc).turn.id).toBe('start');
    await teacher.idle();
    expect(lessons(course).map((l) => l.id)).toEqual(['start']);
    await close();
  });

  test('while a section keeps changing, it waits until the section stands still', async () => {
    const { folder, teacher, model, close } = await opened();
    teacher.settleMs = 300;
    teacher.prepareFirst();
    await teacher.idle();
    await execute(folder, { op: 'curriculum.save', route: ['paths', 'states'], coverage: [], concepts: [{ id: 'paths', title: 'Path amplitudes', objective: 'Add them' }, { id: 'states', title: 'States' }] });
    expect(teacher.prepareFirst()).toBeNull();
    await Bun.sleep(320);
    expect(teacher.prepareFirst()).toBeTruthy();
    await teacher.idle();
    expect(model.steps).toBe(2);
    await close();
  });

  test('moving to another section drops it, and no other section gets one', async () => {
    const { course, teacher, model, close } = await opened();
    teacher.prepareFirst();
    await teacher.idle();
    teacher.learning.enter('states', 'move');
    expect(lessons(course)).toEqual([]);
    expect(teacher.prepareFirst()).toBeNull();
    expect(model.steps).toBe(1);
    await close();
  });

  test('entering the first section itself keeps it', async () => {
    const { course, teacher, close } = await opened();
    const id = teacher.prepareFirst();
    await teacher.idle();
    teacher.learning.enter('paths', 'enter');
    await teacher.idle();
    expect(lessons(course)[0].prepared).toBe(id);
    expect((teacher.startLesson({ id: 'start' }) as Doc).turn.id).toBe(id);
    await close();
  });

  test('a failed attempt is not repeated, here or at the next opening, and Start teaches as usual', async () => {
    const { folder, course, teacher, model, close } = await opened();
    model.fails = true;
    teacher.prepareFirst();
    await teacher.idle();
    expect(teacher.prepareFirst()).toBeNull();
    expect(teacher.prepareFirst()).toBeNull();
    expect(lessons(course)).toEqual([]);
    await close();
    const again = openCourse(folder);
    expect(again.teacher.prepareFirst()).toBeNull();
    expect((again.teacher.startLesson({ id: 'start' }) as Doc).turn.id).toBe('start');
    await again.teacher.idle();
    expect(again.course.records.turn('start')!.status).toBe('completed');
    await again.close();
  });

  test('one cut off by closing the course, or by a crash, is written again at the next opening', async () => {
    const { folder, teacher, model, close } = await opened();
    held(model);
    const first = teacher.prepareFirst()!;
    await until(() => model.steps === 1);
    await close();
    const second = openCourse(folder);
    expect(second.course.records.turn(first)!.status).toBe('paused');
    const id = second.teacher.prepareFirst()!;
    expect(id).toBeTruthy();
    await second.teacher.idle();
    // As a crash leaves it: still running in the database.
    second.course.write((r) => r.db.run("UPDATE turns SET status = 'running' WHERE id = ?", id));
    await second.close();
    const third = openCourse(folder);
    expect(third.course.records.turn(id)!.status).toBe('interrupted');
    expect(third.teacher.prepareFirst()).toBeTruthy();
    await third.teacher.idle();
    expect(lessons(third.course).length).toBe(1);
    await third.close();
  });

  test("a learner's own request goes first, and it is written again after", async () => {
    const { course, teacher, model, close } = await opened();
    const release = held(model);
    const first = teacher.prepareFirst()!;
    await until(() => model.steps === 1);
    teacher.learning.enter('paths', 'enter');
    teacher.learning.ask({ id: 'q1', question: 'Why amplitudes?', anchor: { concept_id: 'paths' } });
    expect(course.records.turn(first)!.status).toBe('paused');
    release();
    await teacher.idle();
    expect(teacher.prepareFirst()).toBeTruthy();
    await teacher.idle();
    await close();
  });

  test('sees the figures of its source pages, as a first lesson without preparation does', async () => {
    const folder = await newCourse();
    const pdf = join(folder, 'lecture.pdf');
    writePdf(pdf, [['Two paths']]);
    const source = ((await execute(folder, { op: 'source.register', path: pdf })) as Doc).source;
    await execute(folder, { op: 'source.readings.save', source_id: source.id, readings: [{ page: 1, text: 'Two paths.', figures: [{ label: 'Figure 1', caption: 'Paths', description: 'Two slits.', box: [0.1, 0.1, 0.9, 0.5] }], problems: [] }] });
    const ref = { source_id: source.id, revision: source.revision, unit_id: 'page-1' };
    await execute(folder, { op: 'curriculum.save', route: ['paths', 'states'], coverage: [], concepts: [{ id: 'paths', title: 'Path amplitudes', links: [ref] }, { id: 'states', title: 'States' }] });
    const { teacher, model, close } = openCourse(folder);
    teacher.prepareFirst();
    await teacher.idle();
    expect(model.images[0].length).toBe(1);
    expect(existsSync(model.images[0][0])).toBe(true);
    expect(model.prompts[0].request).toContain('Image inputs, in order: figure');
    await close();
  });

  test('is not written when a package brought that step, and is not shared as a written lesson', async () => {
    const sender = await opened();
    sender.teacher.prepareFirst();
    await sender.teacher.idle();
    const hidden = join(tempDir(), 'hidden.throughline');
    await exportCourse(sender.folder, hidden, 'lessons');
    expect((inspectPackage(hidden).contents as Doc).lessons).toBe(0);
    // A backup taken now still opens and starts.
    const backup = join(tempDir(), 'backup.throughline');
    await exportCourse(sender.folder, backup, 'everything');
    const restored = openCourse((await importPackage(backup, tempDir(), { mode: 'continue' })).path);
    restored.teacher.startLesson({ id: 'start' });
    await restored.teacher.idle();
    expect(lessons(restored.course).length).toBe(1);
    await restored.close();

    sender.teacher.startLesson({ id: 'start' });
    await sender.teacher.idle();
    await sender.close();
    const file = join(tempDir(), 'taught.throughline');
    await exportCourse(sender.folder, file, 'lessons');
    const taken = openCourse((await importPackage(file, tempDir())).path);
    expect(taken.teacher.prepareFirst()).toBeNull();
    expect((taken.teacher.startLesson({ id: 'start' }) as Doc).prepared).toBe(true);
    expect(taken.model.prompts.length).toBe(0);
    await taken.close();
  });

  test('is written once someone who may learn opens the course, never for a reader', async () => {
    const folder = await newCourse();
    const model = new Slow();
    const seams = localSeams(new FolderCourses([folder]), model);
    let learn = false;
    seams.offers = { offer: async () => ({ library: false, learn }) };
    const server = new CourseServer(seams);
    const call = async (path: string) => (await server.app.fetch(new Request('http://127.0.0.1' + path))).json() as Promise<Doc>;
    const live = `/api/courses/${(await call('/api/session')).courses[0].key}/live`;
    await call(live);
    await Bun.sleep(900);
    expect(model.prompts.length).toBe(0);
    learn = true;
    await call(live);
    await until(() => model.steps === 1);
    await server.close();
  });
});
