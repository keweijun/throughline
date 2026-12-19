// Course fixtures for tests: the Python app's fixture courses (tests/fixtures/courses/format-N.sql), loaded as a course
// folder the way tests/test_course_fixtures.py loads them.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Db } from '../core/platform/db';

export const REPO = resolve(import.meta.dir, '../..');
const FIXTURES = join(REPO, 'tests/fixtures/courses');
export const NOTES = `# Superposition
Two paths reach the same detector, each with a complex amplitude.
The total amplitude is the sum of the path amplitudes.
The probability is the squared magnitude of the total amplitude.
# States
A state is a normalized vector; a global phase changes no probability.
# Measurement
A measurement in a basis gives each outcome with the squared magnitude of its component.
`;

export function tempDir(prefix = 'throughline-'): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** A course folder holding the old-format fixture course of `format`, its stored paths pointing into the folder. */
export function fixtureCourse(format = 7, folder = join(tempDir(), 'course')): string {
  mkdirSync(folder, { recursive: true });
  const path = JSON.stringify(folder).slice(1, -1).replaceAll("'", "''");
  const sql = readFileSync(join(FIXTURES, `format-${format}.sql`), 'utf8').replaceAll('@COURSE@', path);
  const db = new Db(join(folder, 'course.sqlite3'), { create: true });
  db.exec(sql);
  const sources = db.all<{ value: string }>("SELECT value FROM documents WHERE namespace = 'sources'").map((r) => JSON.parse(r.value));
  db.close();
  mkdirSync(join(folder, 'inputs'));
  writeFileSync(join(folder, 'inputs/notes.md'), NOTES);
  const revision = createHash('sha256').update(NOTES).digest('hex');
  for (const source of sources) {
    if (source.revision !== revision) throw new Error('every fixture registers make_course.NOTES');
    mkdirSync(join(folder, 'sources', source.id), { recursive: true });
    writeFileSync(join(folder, 'sources', source.id, source.revision), NOTES);
  }
  return folder;
}
