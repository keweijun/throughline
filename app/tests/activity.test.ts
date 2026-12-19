import { describe, expect, test } from 'bun:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CourseServer } from '../core/server/server';
import { Db } from '../core/platform/db';
import { execute } from '../core/ops/registry';
import '../core/ops/modules';
import { activityRoutes, KINDS, readActivity } from '../local/activity';
import { LibraryCourses } from '../local/library/routes';
import { localSeams } from '../local/seams';
import { startServer } from '../local/serve';
import { VERSION } from '../local/version';
import { fixtureCourse, tempDir } from './fixtures';
import { Scripted } from './scripted';

describe('study activity and about routes', () => {
  test('readActivity reads new-schema events read-only, filters pre-import and sender notes, and supports old-schema courses', async () => {
    const root = tempDir();
    const course = join(root, 'waves');
    await execute(course, { op: 'course.init', title: 'Waves' });
    await execute(course, { op: 'curriculum.save', concepts: [{ id: 'c1', title: 'Intro' }], route: ['c1'], coverage: [] });

    const db = new Db(join(course, 'course.sqlite3'));
    try {
      // Imported at t=100: anything <= 100 is excluded, anything > 100 counts.
      db.run("INSERT INTO course_settings (key, value) VALUES ('imported', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify({ at: 100 }));
      // Pre-import mainline turn (ignored) and post-import mainline turn with revealed_at (counts at revealed_at=250).
      db.run(
        "INSERT INTO turns (id, channel, status, section_id, started_at, revealed_at) VALUES ('t0', 'mainline', 'completed', 'c1', 90, NULL), ('t1', 'mainline', 'completed', 'c1', 110, 250.25)",
      );
      // Practice, sidequestion, drill turns.
      db.run(
        "INSERT INTO turns (id, channel, status, section_id, started_at) VALUES ('t2', 'practice', 'completed', 'c1', 300), ('t3', 'sidequestion', 'completed', 'c1', 400), ('t4', 'drill', 'completed', 'c1', 500)",
      );
      // Check answer on lesson_steps and recall answer on exercise_bodies.
      db.run("INSERT INTO lessons (id, section_id, created_at) VALUES ('l1', 'c1', 120)");
      db.run("INSERT INTO lesson_steps (lesson_id, position, title, answered_at) VALUES ('l1', 0, 'Step 1', 350)");
      db.run("INSERT INTO exercises (id, section_id, updated_at) VALUES ('e1', 'c1', 360)");
      db.run("INSERT INTO exercise_bodies (exercise_id, answer) VALUES ('e1', ?)", JSON.stringify({ choice: 0, correct: true, at: 360 }));
      // Own note counts; sender's note does not.
      db.run(
        "INSERT INTO annotations (id, kind, section_id, note, created_at, data) VALUES ('a1', 'note', 'c1', 'Mine', 450, NULL), ('a2', 'note', 'c1', 'Theirs', 460, ?)",
        JSON.stringify({ from_sender: true }),
      );
    } finally {
      db.close();
    }

    expect(readActivity(course)).toEqual([
      [250.3, KINDS.indexOf('step')],
      [300, KINDS.indexOf('answer')],
      [350, KINDS.indexOf('answer')],
      [360, KINDS.indexOf('answer')],
      [400, KINDS.indexOf('question')],
      [450, KINDS.indexOf('note')],
      [500, KINDS.indexOf('drill')],
    ]);

    // Old-schema course is read without converting it.
    const old = join(root, 'old-course');
    fixtureCourse(4, old);
    const courses = new LibraryCourses([], root);
    const server = new CourseServer(localSeams(courses, new Scripted()));
    activityRoutes(server.app, courses);
    const res = await server.app.fetch(new Request('http://127.0.0.1/api/activity'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { kinds: string[]; courses: { name: string; events: [number, number][] }[] };
    expect(body.kinds).toEqual([...KINDS]);
    expect(body.courses.find((c) => c.name === 'waves')?.events.length).toBe(7);
    expect(body.courses.some((c) => c.name === 'old-course')).toBe(true);
  });

  test('/api/about returns the package version on startServer', async () => {
    const root = tempDir();
    const page = tempDir();
    writeFileSync(join(page, 'index.html'), '<!doctype html>');
    const started = startServer({ folders: [], library: root, page, models: new Scripted() });
    try {
      const res = await fetch(`${started.url}/api/about`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ version: VERSION });
    } finally {
      await started.stop();
    }
  });
});
