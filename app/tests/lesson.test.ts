import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { convert } from '../core/convert/convert';
import { Course } from '../core/course/course';
import { Teacher } from '../core/teach/teacher';
import type { Doc } from '../core/db/record';
import { REPO, fixtureCourse, tempDir } from './fixtures';
import { Scripted, normalise } from './scripted';

function open(folder: string) {
  convert(folder);
  const course = new Course('test', folder);
  const model = new Scripted();
  const teacher = new Teacher(course, model);
  return { course, model, teacher };
}

async function newLessonScenario(teacher: Teacher, course: Course) {
  teacher.startLesson({ id: 'lesson-new', kind: 'new' });
  await teacher.idle();
  const lesson = course.records.lesson('lesson-new')!;
  const check = (lesson.steps as Doc[])[0].check as Doc;
  const wrong = [...(check.options as Doc[]).keys()].find((i) => i !== check.correct)!;
  teacher.answerCheck('lesson-new', 'lesson-new', wrong);
  await teacher.idle();
  teacher.continueLesson('lesson-new', { id: 'continue-1' });
  await teacher.idle();
  teacher.continueLesson('lesson-new', { id: 'continue-2' });
  await teacher.idle();
}

describe('a stepped lesson with a fake model', () => {
  test('starts, records the plan and check, prepares the next step, repairs a missed check and continues', async () => {
    const { course, model, teacher } = open(fixtureCourse(7));
    const events: string[] = [];
    course.subscribe((e) => events.push(e.type));
    await newLessonScenario(teacher, course);
    const lesson = course.records.lesson('lesson-new')!;
    const steps = lesson.steps as Doc[];
    expect(steps.map((s) => s.title)).toEqual(['Global phase', 'Relative phase', 'Measurement probabilities']);
    expect(steps.every((s) => s.replied)).toBe(true);
    expect((steps[0].answer as Doc).correct).toBe(false);
    // Four lesson prompts: step 1, step 2 prepared, step 2 prepared again with the repair, step 3 prepared.
    expect(model.prompts.length).toBe(4);
    expect(model.prompts[2].request).toContain('chose a wrong option on');
    // The replaced lesson stays to read.
    expect(course.records.lessons('states').filter((l) => l.replaced_by === 'lesson-new').length).toBe(1);
    // The learner saw the deltas and the rows change.
    expect(events).toContain('delta');
    expect(events).toContain('rows');
    // The reply's memory note was recorded.
    expect([...course.records.all('memory').values()].some((e) => (e as Doc).text === 'global phase')).toBe(true);
    await teacher.close();
    course.close();
  });

  const python = join(REPO, '.venv/bin/python');
  test.skipIf(!existsSync(python))('sends the same prompts as the Python app for the same course state', async () => {
    for (const scenario of ['new-lesson', 'first-lesson']) {
      const original = fixtureCourse(7);
      const copy = join(tempDir(), 'course');
      cpSync(original, copy, { recursive: true });
      const run = spawnSync(python, [join(REPO, 'app/scripts/python-prompts.py'), copy, scenario], { encoding: 'utf8', maxBuffer: 1 << 26 });
      expect(run.status).toBe(0);
      const expected = normalise(JSON.parse(run.stdout) as string[]);

      const { course, model, teacher } = open(original);
      if (scenario === 'new-lesson') await newLessonScenario(teacher, course);
      else {
        const position = course.records.setting<Doc>('position')!.concept_id as string;
        const plan = course.plan();
        teacher.enterSection(plan.route[plan.route.indexOf(position) + 1], 'enter-1');
        await teacher.idle();
        teacher.startLesson({ id: 'lesson-first' });
        await teacher.idle();
      }
      const actual = normalise(model.prompts.map((p) => p.text()));
      expect(actual.length).toBe(expected.length);
      for (let i = 0; i < expected.length; i++) expect([scenario, i, actual[i]]).toEqual([scenario, i, expected[i]]);
      await teacher.close();
      course.close();
    }
  }, 60000);
});
