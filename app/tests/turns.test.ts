// Every prompt of the turns beyond a lesson (side questions, practice, preparation, memory, consolidation, key points,
// chapter sheets, drills), compared byte for byte with the Python app's for the same course state and replies.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { convert } from '../core/convert/convert';
import { Course } from '../core/course/course';
import { Teacher } from '../core/teach/teacher';
import { REPO, fixtureCourse, tempDir } from './fixtures';
import { hasPython, PYTHON } from './ops';
import { TurnScripted, runTurns } from './turns';

/** Random ids (uuids in turn and job ids) are named in order of appearance, in every prompt alike; times differ. */
function normalise(prompts: string[]): string[] {
  const names = new Map<string, string>();
  return prompts.map((p) =>
    p.replace(/"(created_at|updated_at|started_at|answered_at|written_at|used_at|at|assessed_at|skipped_at)": [0-9.e+-]+/g, '"$1": 0').replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
      if (!names.has(id)) names.set(id, `uuid-${names.size + 1}`);
      return names.get(id)!;
    }),
  );
}

describe('turns beyond a lesson', () => {
  for (const scenario of ['questions', 'practice', 'background', 'drill']) {
    test.skipIf(!hasPython)(`${scenario}: the same prompts as the Python app`, async () => {
      const original = fixtureCourse(7);
      const copy = join(tempDir(), 'course');
      cpSync(original, copy, { recursive: true });
      const run = spawnSync(PYTHON, [join(REPO, 'app/scripts/python-turns.py'), copy, scenario], { encoding: 'utf8', maxBuffer: 1 << 26 });
      expect(run.status).toBe(0);
      const expected = normalise(JSON.parse(run.stdout) as string[]);

      convert(original);
      const course = new Course('test', original);
      const model = new TurnScripted();
      const teacher = new Teacher(course, model);
      const learning = teacher.learning;
      learning.keyPointsAhead = false;
      await runTurns(scenario, teacher, learning, course);
      const actual = normalise(model.prompts.map((p) => p.text()));
      learning.stop();
      await teacher.close();
      course.close();
      expect(actual.length).toBe(expected.length);
      for (let i = 0; i < expected.length; i++) expect([scenario, i, actual[i]]).toEqual([scenario, i, expected[i]]);
    }, 60000);
  }
});
