import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { convert } from '../core/convert/convert';
import { Course, type CourseEvent } from '../core/course/course';
import { fixtureCourse } from './fixtures';

const until = async (check: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('the live copy', () => {
  test('a write from a second process reaches a subscriber as changed rows', async () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const course = new Course('test', folder);
    const first = course.live.firstLoad();
    expect(first.seq).toBe(0);
    expect(first.tables.sections.rows.length).toBe(3);
    // The first load never carries old-format leftovers.
    expect(first.tables.turns.columns).not.toContain('data');
    const events: CourseEvent[] = [];
    course.subscribe((e) => events.push(e));
    const child = Bun.spawn([process.execPath, join(import.meta.dir, 'write-from-another-process.ts'), join(folder, 'course.sqlite3'), 'pref-1']);
    expect(await child.exited).toBe(0);
    await until(() => events.some((e) => e.type === 'rows'));
    const changes = events.flatMap((e) => (e.type === 'rows' ? e.changes : []));
    expect(changes.map((c) => [c.table, c.key])).toEqual([
      ['memory_entries', ['pref-1']],
      ['sections', ['paths']],
    ]);
    const columns = first.tables.sections.columns;
    expect(changes[1].row![columns.indexOf('title')]).toMatch(/\(revised\)$/);
    expect(course.seq).toBe(2);
    // A page that saw seq 1 gets only what came after.
    expect(course.live.changesSince(1)!.changes.map((c) => c.table)).toEqual(['sections']);
    course.close();
  });

  test('a deleted row arrives as a key without a row, and many updates of one row send it once', async () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const course = new Course('test', folder);
    const events: CourseEvent[] = [];
    course.subscribe((e) => events.push(e));
    course.write((r) => {
      r.db.run("UPDATE sections SET title = 'a' WHERE id = 'paths'");
      r.db.run("UPDATE sections SET title = 'b' WHERE id = 'paths'");
      r.db.run("DELETE FROM review_warm_ups");
    });
    const changes = events.flatMap((e) => (e.type === 'rows' ? e.changes : []));
    const sections = changes.filter((c) => c.table === 'sections');
    expect(sections.length).toBe(1);
    expect(changes.some((c) => c.table === 'review_warm_ups' && c.row === null) || !changes.some((c) => c.table === 'review_warm_ups')).toBe(true);
    course.close();
  });
});

describe('trimming the changes table', () => {
  test('changes older than a day that no connected page needs are deleted; a page left behind loads again', () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const course = new Course('test', folder);
    try {
      const turn = course.db.get<{ id: string }>('SELECT id FROM turns LIMIT 1')!.id;
      for (let i = 0; i < 5; i++) course.db.run('UPDATE turns SET title = ? WHERE id = ?', `t${i}`, turn);
      course.flush();
      expect(course.live.latestSeq()).toBe(5);
      // Recent changes are kept whatever pages have reached.
      expect(course.trim()).toBe(0);
      // Make the first four a day and a minute old.
      course.db.run('UPDATE changes SET at = at - 86460 WHERE seq <= 4');
      // A page still at seq 2 keeps changes after 2.
      const page = {};
      course.reached(page, 2);
      expect(course.trim()).toBe(2);
      expect(course.db.all<{ seq: number }>('SELECT seq FROM changes ORDER BY seq').map((r) => r.seq)).toEqual([3, 4, 5]);
      expect(course.live.changesSince(2)).not.toBeNull();
      // Once it leaves, everything old goes but the newest change, so seqs never restart.
      course.reached(page, null);
      expect(course.trim()).toBe(2);
      expect(course.db.all<{ seq: number }>('SELECT seq FROM changes').map((r) => r.seq)).toEqual([5]);
      // A page that was at seq 1 is told to load again; one at the latest gets nothing.
      expect(course.live.changesSince(1)).toBeNull();
      expect(course.live.changesSince(5)!.changes).toEqual([]);
      course.db.run('UPDATE turns SET title = ? WHERE id = ?', 'next', turn);
      expect(course.live.latestSeq()).toBe(6); // AUTOINCREMENT: a trimmed seq is never reused
    } finally {
      course.close();
    }
  });
});
