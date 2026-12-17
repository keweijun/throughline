// Chapter builds, course changes, hand-offs, covers and the background jobs compared with the Python app's: the same
// requests on the same old-format course give the same results, error codes and messages (times normalised).
import { describe, expect, test } from 'bun:test';
import { Course } from '../core/course/course';
import { executeOn } from '../core/ops/registry';
import { recordResult } from '../core/ops/handoffs';
import { fixtureCourse } from './fixtures';
import { compare, hasPython, normalise, ref, runPort, runPython } from './ops';

const DONE_TURN = '181ec7be-3c08-4746-92bf-472faf86aadc'; // a completed turn in the fixture course
const PAUSED_TURN = 'practice-dd3f7ae6-f00c-433b-87f8-a87810eb1d9e';
const outline = (...extra: string[]) => ({
  op: 'curriculum.outline',
  chapters: [{ id: 'superposition' }, { id: 'measurement' }, ...extra.map((id) => ({ id, title: `Chapter ${id}` }))],
});
const interference = { id: 'interference', title: 'Interference', prerequisites: ['paths'], links: [ref('line-2')] };

describe('chapter builds', () => {
  test.skipIf(!hasPython)('request, begin, reject, retry, complete, fail and discard match the Python app', async () => {
    await compare(fixtureCourse(7), () => [
      [
        { op: 'chapter_build.list' },
        { op: 'chapter_build.request', chapter_id: 'superposition' },
        { op: 'chapter_build.request', chapter_id: 'nope' },
        outline('later', 'last', 'extra'),
        { op: 'chapter_build.request', chapter_id: 'later', trigger: 'bot' },
        { op: 'chapter_build.begin', chapter_id: 'later', turn_id: 't' },
        { op: 'chapter_build.request', chapter_id: 'later' },
        { op: 'chapter_build.request', chapter_id: 'later' },
        { op: 'chapter_build.request', chapter_id: 'last' },
        { op: 'chapter_build.begin', chapter_id: 'later', turn_id: '' },
        { op: 'chapter_build.begin', chapter_id: 'later', turn_id: 'gone' },
        // A building record whose turn is unknown reads as interrupted.
        { op: 'chapter_build.list' },
        { op: 'chapter_build.complete', chapter_id: 'later', turn_id: 'other', concepts: [] },
        { op: 'chapter_build.reject', chapter_id: 'later', turn_id: 'gone', error: 'Bad JSON', reply: 'oops' },
        { op: 'chapter_build.list' },
        { op: 'chapter_build.begin', chapter_id: 'later', turn_id: DONE_TURN },
        { op: 'chapter_build.list' },
        { op: 'chapter_build.complete', chapter_id: 'later', turn_id: DONE_TURN, concepts: [{ id: 'interference' }] },
        { op: 'chapter_build.complete', chapter_id: 'later', turn_id: DONE_TURN, concepts: [interference], summary: '  Two paths  ' },
        { op: 'chapter_build.list' },
        { op: 'curriculum.chapter.view', chapter_id: 'later' },
        // Two rejections fail a build; the learner asks again.
        { op: 'chapter_build.request', chapter_id: 'last', trigger: 'auto' },
        { op: 'chapter_build.begin', chapter_id: 'last', turn_id: PAUSED_TURN },
        { op: 'chapter_build.list' },
        { op: 'chapter_build.reject', chapter_id: 'last', turn_id: PAUSED_TURN },
        { op: 'chapter_build.begin', chapter_id: 'last', turn_id: DONE_TURN },
        { op: 'chapter_build.reject', chapter_id: 'last', turn_id: DONE_TURN, error: 'Still wrong' },
        { op: 'chapter_build.request', chapter_id: 'last', trigger: 'auto' },
        { op: 'chapter_build.request', chapter_id: 'last' },
        // Built some other way meanwhile: a queued build reads as done, and completing it discards the reply.
        { op: 'chapter_build.begin', chapter_id: 'last', turn_id: DONE_TURN },
        { op: 'curriculum.chapter.save', chapter_id: 'last', concepts: [{ id: 'phase', title: 'Phase', prerequisites: ['outcomes'] }] },
        { op: 'chapter_build.list' },
        { op: 'chapter_build.complete', chapter_id: 'last', turn_id: DONE_TURN, concepts: [] },
        { op: 'chapter_build.request', chapter_id: 'extra' },
        { op: 'curriculum.chapter.save', chapter_id: 'extra', concepts: [{ id: 'extra', title: 'Extra' }] },
        { op: 'chapter_build.list' },
        { op: 'chapter_build.begin', chapter_id: 'extra', turn_id: DONE_TURN },
        { op: 'chapter_build.begin', chapter_id: 'nope', turn_id: DONE_TURN },
      ],
    ]);
  });
});

describe('course changes', () => {
  test.skipIf(!hasPython)('suggest, supersede, resolve, list and history match the Python app', async () => {
    await compare(fixtureCourse(7), () => [
      [
        { op: 'course_change.list' },
        { op: 'course_change.history' },
        { op: 'course_change.suggest', concept_id: 'paths', request: 'x' },
        { op: 'course_change.suggest', turn_id: 't1', concept_id: 'nope', request: 'x' },
        { op: 'course_change.suggest', turn_id: 't1', concept_id: 'paths', request: '  ' },
        { op: 'course_change.suggest', turn_id: 't1', concept_id: 'paths', request: 'x'.repeat(301) },
        { op: 'course_change.suggest', turn_id: 't1', concept_id: 'paths', request: '  Add a section on phasors  ' },
        { op: 'course_change.suggest', turn_id: 't1', concept_id: 'states', request: 'Something else' },
        { op: 'course_change.suggest', turn_id: 't2', concept_id: 'states', request: 'Slow down the states section' },
        { op: 'course_change.list' },
        { op: 'course_change.resolve', id: 't9', status: 'opened' },
        { op: 'course_change.resolve', id: 't2', status: 'done' },
        { op: 'course_change.resolve', status: 'opened' },
        { op: 'course_change.resolve', id: 't2', status: 'dismissed' },
        { op: 'course_change.list' },
        { op: 'course_change.history' },
      ],
    ]);
  });
});

describe('hand-offs', () => {
  const place = { kind: 'chapter', chapter_id: 'superposition' };
  test.skipIf(!hasPython)('save and list match the Python app', async () => {
    await compare(fixtureCourse(7), () => [
      [
        { op: 'handoff.list' },
        { op: 'handoff.save', place, label: 'A sheet', request: 'Write a sheet', thread_id: 'th1' },
        { op: 'handoff.save', id: 'h1', place: { kind: 'nowhere' }, label: 'A sheet', request: 'Write a sheet', thread_id: 'th1' },
        { op: 'handoff.save', id: 'h1', place: { kind: 'chapter', chapter_id: 3 }, label: 'A sheet', request: 'Write a sheet', thread_id: 'th1' },
        { op: 'handoff.save', id: 'h1', place, label: 'x'.repeat(121), request: 'Write a sheet', thread_id: 'th1' },
        { op: 'handoff.save', id: 'h1', place, label: 'A sheet', request: ' ', thread_id: 'th1' },
        { op: 'handoff.save', id: 'h1', place, label: 'A sheet', request: 'Write a sheet' },
        { op: 'handoff.save', id: 'h1', place, label: '  A sheet ', request: 'Write a sheet', thread_id: 'th1' },
        { op: 'handoff.save', id: 'h1', place, label: 'Another', request: 'Again', thread_id: 'th2' },
        { op: 'handoff.save', id: 'h2', place: { kind: 'intro' }, label: 'Exercises', request: 'Make exercises', thread_id: 'th3' },
        { op: 'handoff.list' },
      ],
    ]);
  });

  test.skipIf(!hasPython)("a result recorded through recordResult matches the Python app's sheet.save with a handoff_id", async () => {
    // sheet.save is not ported yet: Python records the result through it, the port through recordResult directly.
    const python = fixtureCourse(7);
    const port = fixtureCourse(7);
    const sheet = { kind: 'sheet', id: 's1', title: 'Phases' };
    const before = [{ op: 'handoff.save', id: 'h1', place: { kind: 'intro' }, label: 'A sheet', request: 'Write a sheet', thread_id: 'th1' }];
    const expected = runPython(python, [
      ...before,
      { op: 'sheet.save', id: 's1', title: 'Phases', markdown: '# Phases', handoff_id: 'h1' },
      { op: 'sheet.save', id: 's2', title: 'Early', markdown: '# Early', handoff_id: 'h-early' },
      { op: 'sheet.save', id: 's3', title: 'None', markdown: '# None' },
      { op: 'sheet.save', id: 's4', title: 'Bad', markdown: '# Bad', handoff_id: ' ' },
      { op: 'handoff.list' },
      { op: 'handoff.save', id: 'h-early', place: { kind: 'intro' }, label: 'Early', request: 'Early', thread_id: 'th2' },
      { op: 'handoff.list' },
    ]);
    await runPort(port, before);
    const course = new Course('test', port);
    const errors: unknown[] = [];
    try {
      course.write((r) => {
        recordResult(r, 'h1', sheet);
        recordResult(r, 'h-early', { kind: 'sheet', id: 's2', title: 'Early' });
        recordResult(r, undefined, { kind: 'sheet', id: 's3', title: 'None' });
      });
      try {
        course.write((r) => recordResult(r, ' ', { kind: 'sheet', id: 's4', title: 'Bad' }));
      } catch (error) {
        errors.push({ error: (error as { code: string }).code, message: (error as Error).message });
      }
    } finally {
      course.close();
    }
    const actual = await runPort(port, [
      { op: 'handoff.list' },
      { op: 'handoff.save', id: 'h-early', place: { kind: 'intro' }, label: 'Early', request: 'Early', thread_id: 'th2' },
      { op: 'handoff.list' },
    ]);
    expect(errors).toEqual([expected[4]]);
    expect(normalise(actual)).toEqual(normalise(expected.slice(5)));
  });
});

describe('covers', () => {
  test.skipIf(!hasPython)('list and save match the Python app', async () => {
    await compare(fixtureCourse(7), () => [
      [
        { op: 'cover.list' },
        { op: 'cover.save', pattern: 'waves' },
        { op: 'cover.save', name: '  ', pattern: 'waves' },
        { op: 'cover.save', name: 'Two\nlines', pattern: 'waves' },
        { op: 'cover.save', name: 'A name far too long for a card', pattern: 'waves' },
        { op: 'cover.save', name: 'Optics', pattern: 'spirals' },
        { op: 'cover.save', name: 'Optics', pattern: "it's" },
        { op: 'cover.save', name: 'Optics', pattern: 3 },
        { op: 'cover.save', name: 'Optics' },
        { op: 'cover.save', name: '  Quantum \t  Physics ', pattern: 'orbits' },
        { op: 'cover.list' },
        { op: 'cover.save', name: '量子力学', pattern: 'waves' },
        { op: 'cover.list' },
      ],
    ]);
  });
});

describe('background jobs', () => {
  test.skipIf(!hasPython)('enqueue, claim, submit, review, pause, retry and view match the Python app', async () => {
    const ids = [`stream-user:${DONE_TURN}`, `stream:${DONE_TURN}`];
    const note = { text: 'Learner mixed up phase and amplitude', interaction_ids: [ids[0]], source_refs: [ref('line-6')] };
    await compare(fixtureCourse(7), () => [
      [
        { op: 'background.view' },
        { op: 'background.enqueue', interaction_ids: ids },
        { op: 'background.enqueue', id: 'j1', interaction_ids: [] },
        { op: 'background.enqueue', id: 'j1', interaction_ids: [ids[0], ids[0]] },
        { op: 'background.enqueue', id: 'j1', interaction_ids: ['nope'] },
        { op: 'background.enqueue', id: 'j1', interaction_ids: ids, concept_id: 'nope' },
        { op: 'background.enqueue', id: 'j1', interaction_ids: ids, concept_id: 'states' },
        { op: 'background.enqueue', id: 'j1', interaction_ids: ids, concept_id: 'states' },
        { op: 'background.enqueue', id: 'j1', interaction_ids: ids },
        { op: 'background.view', id: 'j1' },
        { op: 'background.view', id: 'nope' },
        { op: 'background.claim', id: 'j1' },
        { op: 'background.submit', id: 'j1', request_id: 'r0', attempt_id: 'a1', notes: [note] },
        { op: 'background.claim', id: 'j1', request_id: 'r1', attempt_id: 'a1' },
        { op: 'background.claim', id: 'j1', request_id: 'r1', attempt_id: 'a1' },
        { op: 'background.claim', id: 'j1', request_id: 'r1', attempt_id: 'a2' },
        { op: 'background.submit', id: 'j1', request_id: 'r2', attempt_id: 'a1', notes: [] },
        { op: 'background.submit', id: 'j1', request_id: 'r2', attempt_id: 'a1', notes: [{ ...note, extra: 1 }] },
        { op: 'background.submit', id: 'j1', request_id: 'r2', attempt_id: 'a1', notes: [{ ...note, interaction_ids: ['other'] }] },
        { op: 'background.submit', id: 'j1', request_id: 'r2', attempt_id: 'a1', notes: [{ ...note, source_refs: [ref('line-2')] }] },
        { op: 'background.submit', id: 'j1', request_id: 'r2', attempt_id: 'a1', notes: [{ ...note, source_refs: 'x' }] },
        { op: 'background.review', id: 'j1', request_id: 'r3', decision: 'accept', reason: 'x' },
        { op: 'background.submit', id: 'j1', request_id: 'r2', attempt_id: 'a1', notes: [note] },
        { op: 'background.review', id: 'j1', request_id: 'r3', decision: 'maybe', reason: 'x' },
        { op: 'background.review', id: 'j1', request_id: 'r4', decision: 'accept', reason: 'Matches the transcript' },
        { op: 'background.view' },
        { op: 'background.pause', id: 'j1', request_id: 'r5', reason: 'x' },
        { op: 'background.retry', id: 'j1', request_id: 'r6' },
        // A second job goes stale when the course changes under it.
        { op: 'background.enqueue', id: 'j2', interaction_ids: [ids[1]] },
        { op: 'background.claim', id: 'j2', request_id: 'r7', attempt_id: 'b1' },
        { op: 'course_change.suggest', turn_id: 't1', concept_id: 'paths', request: 'More on phase' },
        { op: 'background.pause', id: 'j2', request_id: 'r8', reason: 'Waiting' },
        { op: 'background.pause', id: 'j2', request_id: 'r8', reason: 'Different' },
        { op: 'background.retry', id: 'j2', request_id: 'r9' },
        { op: 'background.claim', id: 'j2', request_id: 'r10', attempt_id: 'b1' },
        { op: 'background.claim', id: 'j2', request_id: 'r11', attempt_id: 'b2' },
        { op: 'background.submit', id: 'j2', request_id: 'r12', attempt_id: 'b2', notes: [{ text: 'A note', interaction_ids: [ids[1]] }] },
        { op: 'background.review', id: 'j2', request_id: 'r13', decision: 'reject', reason: 'Too vague' },
        { op: 'background.retry', id: 'j2', request_id: 'r14' },
        { op: 'cover.save', name: 'Optics', pattern: 'waves' },
        { op: 'background.view' },
      ],
    ]);
  });
});

describe('ported operations run in the transaction Python used', () => {
  test('reads run read-only', async () => {
    const { operation } = await import('../core/ops/registry');
    const reads = ['background.view', 'chapter_build.list', 'cover.list', 'course_change.history', 'course_change.list', 'curriculum.chapter.view', 'curriculum.check', 'curriculum.context', 'curriculum.coverage', 'curriculum.view', 'handoff.list'];
    for (const name of reads) expect([name, operation(name)?.read]).toEqual([name, true]);
    const folder = fixtureCourse(7);
    await runPort(folder, []);
    const course = new Course('test', folder);
    try {
      expect(await executeOn(course, { op: 'cover.list' })).toHaveProperty('patterns');
    } finally {
      course.close();
    }
  });
});
