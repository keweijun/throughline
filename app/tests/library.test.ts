import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CourseServer } from '../core/server/server';
import { needsConversion } from '../core/convert/convert';
import { execute } from '../core/ops/registry';
import '../core/ops/modules';
import { localSeams, courseKey } from '../local/seams';
import { LibraryCourses, libraryRoutes } from '../local/library/routes';
import { acquireLease, archived, freeName, inks, listCourses, restore, trash, trashed } from '../local/library/library';
import { inkFromTitle } from '../web/src/lib/courseColour';
import { OperationError } from '../core/course/records';
import { fixtureCourse, tempDir } from './fixtures';
import { Scripted } from './scripted';

/** A library with an old-format course (format 4), a converted one, and a broken one. */
function library() {
  const root = tempDir();
  fixtureCourse(4, join(root, 'quantum-v1'));
  const converted = fixtureCourse(7, join(root, 'optics'));
  mkdirSync(join(root, 'broken'));
  writeFileSync(join(root, 'broken', 'course.sqlite3'), 'not a database');
  mkdirSync(join(root, 'notes')); // a folder without a course is not listed
  return { root, converted };
}

function serve(root: string) {
  const courses = new LibraryCourses([], root);
  const server = new CourseServer(localSeams(courses, new Scripted()));
  const opened: string[] = [];
  libraryRoutes(server.app, courses, server, { open: (path) => (opened.push(path), { opened: path, shown: true }) });
  const call = async (path: string, init?: RequestInit) => {
    const response = await server.app.fetch(new Request('http://127.0.0.1' + path, init));
    return { status: response.status, body: (await response.json()) as any };
  };
  const json = (method: string, body: unknown) => ({ method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { courses, server, call, json, opened };
}

describe('the library', () => {
  test('listing: every course, an old one from its old file without converting it, a broken one with its error', async () => {
    const { root } = library();
    const listed = await listCourses(root);
    expect(listed.map((c) => c.name).sort()).toEqual(['broken', 'optics', 'quantum-v1']);
    const old = listed.find((c) => c.name === 'quantum-v1')!;
    expect(old).toMatchObject({ convert: 'needed', archived: false });
    expect(old.title).toBeTruthy();
    expect(needsConversion(join(root, 'quantum-v1', 'course.sqlite3'))).toBe(true); // listing never converts
    expect(listed.find((c) => c.name === 'broken')!.error).toBeTruthy();
    // course.status, the plan and coverage of a converted course, as `throughline courses` lists them.
    await execute(join(root, 'optics'), { op: 'course.status' });
    const optics = (await listCourses(root)).find((c) => c.name === 'optics')!;
    expect(Object.keys(optics)).toEqual(['name', 'path', 'title', 'sources', 'concepts', 'needs_review', 'current', 'position', 'goal', 'cover', 'updated', 'archived', 'ink']);
    expect(optics.concepts).toBe(3);
  });

  test('opening an old course converts it, with its progress on the card while it runs', async () => {
    const { root } = library();
    const { call, json } = serve(root);
    const before = await call('/api/library');
    expect(before.body.courses.find((c: any) => c.name === 'quantum-v1').convert).toBe('needed');
    const opened = await call('/api/library/open', json('POST', { name: 'quantum-v1' }));
    expect(opened.status).toBe(200);
    expect(opened.body.key).toBe(courseKey(join(root, 'quantum-v1')));
    expect(existsSync(join(root, 'quantum-v1', 'backups', 'course-format-4.sqlite3'))).toBe(true);
    const after = await call('/api/library');
    expect(after.body.courses.find((c: any) => c.name === 'quantum-v1').convert).toBeUndefined();
    expect(after.body.active).toBe(join(root, 'quantum-v1'));
    // The course's live copy loads under its key.
    const live = await call(`/api/courses/${opened.body.key}/live`);
    expect(live.body.tables.sections.rows.length).toBe(3);
  });

  test('a course request converts an old course first', async () => {
    const { root } = library();
    const { call } = serve(root);
    const key = courseKey(join(root, 'quantum-v1'));
    const live = await call(`/api/courses/${key}/live`);
    expect(live.status).toBe(200);
    expect(needsConversion(join(root, 'quantum-v1', 'course.sqlite3'))).toBe(false);
  });

  test('rename, archive, delete to the trash and restore under a free name', async () => {
    const { root } = library();
    const { call, json, opened } = serve(root);
    expect((await call('/api/library/courses/optics/title', json('PUT', { title: 'Wave optics' }))).body).toEqual({ name: 'optics', title: 'Wave optics' });
    expect((await call('/api/library/courses/optics/archived', json('PUT', { archived: true }))).body).toEqual({ name: 'optics', archived: true });
    expect(archived(root).has('optics')).toBe(true);
    expect((await call('/api/library')).body.courses.find((c: any) => c.name === 'optics').archived).toBe(true);
    // Open it (the server holds it), then delete: the server lets it go, it moves to the trash and leaves the archive.
    await call(`/api/courses/${courseKey(join(root, 'optics'))}/live`);
    const deleted = await call('/api/library/courses/optics', { method: 'DELETE' });
    expect(deleted.body).toMatchObject({ name: 'optics', title: 'Wave optics' });
    expect(existsSync(join(root, 'optics'))).toBe(false);
    expect(archived(root).has('optics')).toBe(false);
    const listed = (await call('/api/library')).body;
    expect(listed.trash.map((e: any) => e.name)).toEqual(['optics']);
    expect(listed.courses.some((c: any) => c.name === 'optics')).toBe(false);
    // A course of that name appears meanwhile; the restored one takes a free name.
    fixtureCourse(7, join(root, 'optics'));
    const restored = await call(`/api/library/trash/${listed.trash[0].id}/restore`, { method: 'POST' });
    expect(restored.body).toEqual({ name: 'optics-2', title: 'Wave optics' });
    expect(existsSync(join(root, 'optics-2', '.moving'))).toBe(false);
    await call('/api/library/trash/show', { method: 'POST' });
    expect(opened).toEqual([join(root, '.throughline', 'trash')]);
    expect((await call('/api/library/courses/nope/archived', json('PUT', { archived: true }))).status).toBe(404);
  });

  test('a course another host holds is not moved; a write to a trashed course is refused', async () => {
    const { root } = library();
    const lease = acquireLease(join(root, 'optics'));
    await expect(trash(root, 'optics')).rejects.toThrow(OperationError);
    lease.release();
    const entry = await trash(root, 'optics');
    expect(trashed(root).map((e) => e.id)).toEqual([entry.id]);
    const { writeGuard } = await import('../local/library/moving');
    await expect(execute(entry.path, { op: 'course.rename', title: 'x' }, { guard: writeGuard })).rejects.toThrow('moved to the trash');
    restore(root, entry.id);
    expect(freeName(root, 'optics')).toBe('optics-2');
    expect(readFileSync(join(root, 'optics', 'course.sqlite3')).length).toBeGreaterThan(0);
  });
});

describe('throughline courses', () => {
  test('prints the library as JSON, without converting anything', async () => {
    const { root } = library();
    const { main } = await import('../local/cli');
    const before = process.env.THROUGHLINE_HOME;
    process.env.THROUGHLINE_HOME = root;
    try {
      const out: string[] = [];
      expect(await main(['courses'], { out: (t) => out.push(t), err: () => {}, stdin: () => '' })).toBe(0);
      const result = JSON.parse(out.join('')).result;
      expect(result.root).toBe(root);
      expect(result.courses.map((c: any) => c.name).sort()).toEqual(['broken', 'optics', 'quantum-v1']);
      expect(needsConversion(join(root, 'quantum-v1', 'course.sqlite3'))).toBe(true);
    } finally {
      if (before === undefined) delete process.env.THROUGHLINE_HOME;
      else process.env.THROUGHLINE_HOME = before;
    }
  });
});

describe('the library and Studio', () => {
  test("a course's chats go to the trash with it and come back; a delete waits while Studio works in it", async () => {
    const { root } = library();
    const { localStudio } = await import('../local/seams');
    const { CodexAgent } = await import('../core/studio/codex-agent');
    const config = join(tempDir(), 'studio.json');
    const optics = join(root, 'optics');
    writeFileSync(config, JSON.stringify({ courses: { [optics]: ['thread-1'] } }));
    const studio = localStudio(root, new CodexAgent(['bun', join(import.meta.dir, 'fake-studio.ts'), join(tempDir(), 'log')]), config);
    const courses = new LibraryCourses([], root);
    const server = new CourseServer(localSeams(courses, new Scripted(), studio));
    libraryRoutes(server.app, courses, server, { open: () => ({}), studio });
    const call = async (path: string, init?: RequestInit) => {
      const response = await server.app.fetch(new Request('http://127.0.0.1' + path, init));
      return { status: response.status, body: (await response.json()) as any };
    };
    // While a Studio turn runs in the course, it is not deleted.
    (studio as unknown as { active: Map<string, unknown> }).active.set('thread-1', {});
    const busy = await call('/api/library/courses/optics', { method: 'DELETE' });
    expect([busy.status, busy.body.error.code]).toEqual([409, 'course_busy']);
    (studio as unknown as { active: Map<string, unknown> }).active.delete('thread-1');

    const deleted = await call('/api/library/courses/optics', { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    const filed = () => JSON.parse(readFileSync(config, 'utf8')).courses as Record<string, string[]>;
    const trashed = Object.keys(filed()).find((k) => k.includes('.throughline'))!;
    expect(filed()[trashed]).toEqual(['thread-1']);
    expect(filed()[optics]).toBeUndefined();
    await call(`/api/library/trash/${deleted.body.id}/restore`, { method: 'POST' });
    expect(filed()[optics]).toEqual(['thread-1']);
    await studio.close?.();
  });
});

describe('courses from a newer Throughline', () => {
  test('are listed with the error, in either format, and not converted', async () => {
    const root = tempDir();
    const old = fixtureCourse(7, join(root, 'old'));
    const { Db } = await import('../core/platform/db');
    const db = new Db(join(old, 'course.sqlite3'));
    db.run("UPDATE documents SET value = '{\"version\": 9}' WHERE namespace = 'course' AND key = 'schema'");
    db.close();
    const [listed] = await listCourses(root);
    expect(listed.error).toContain('newer version of Throughline (format 9)');
    expect(needsConversion(join(old, 'course.sqlite3'))).toBe(true);
  });

  test("each course gets a colour the library's other courses don't wear, kept from then on and through the trash", async () => {
    // The owner's five courses: their titles alone pick only purple and blue (three and two).
    const titles = ['物理化学', '计算机系统概论', '分析化学期中考：3小时复习', '大学物理期中复习：建模与解题', '数据结构前五章复习'];
    expect(new Set(titles.map(inkFromTitle)).size).toBe(2);
    const root = tempDir();
    for (const [i, title] of titles.entries()) {
      fixtureCourse(7, join(root, `c${i}`));
      await execute(join(root, `c${i}`), { op: 'course.rename', title });
    }
    const first = await listCourses(root);
    const given = Object.fromEntries(first.map((c) => [c.name, c.ink as number]));
    expect(new Set(Object.values(given)).size).toBe(5);
    // A course keeps its title's colour when nobody else wears it: at least one of each title colour stays.
    expect(Object.values(given)).toContain(inkFromTitle('物理化学'));
    expect(inks(root)).toEqual(given);
    // Listed again, nothing moves; a sixth course gets a sixth colour.
    fixtureCourse(7, join(root, 'c5'));
    const again = await listCourses(root);
    for (const c of again) if (c.name !== 'c5') expect(c.ink).toBe(given[c.name]);
    expect(new Set(again.map((c) => c.ink)).size).toBe(6);
    // Deleted and restored, a course wears the colour it had; while away, its colour is free for others.
    const deleted = await trash(root, 'c2');
    expect(inks(root).c2).toBeUndefined();
    restore(root, deleted.id);
    expect((await listCourses(root)).find((c) => c.name === 'c2')!.ink).toBe(given.c2);
    // Other keys in the library's own file are kept.
    expect(JSON.parse(readFileSync(join(root, '.throughline', 'library.json'), 'utf8'))).toHaveProperty('inks');
  });
});
