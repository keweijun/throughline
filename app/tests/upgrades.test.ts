// Old formats 1-6: each fixture course (tests/fixtures/courses/format-N.sql) converted by the port, compared document
// by document with the same fixture migrated by the Python app (throughline/migrations.py's upgrade, which runs when
// the Python app opens a course). Every learning record the format holds is checked as kept (KEPT in
// tests/test_course_fixtures.py), and the converted course answers its first operations.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { convert, ConversionError } from '../core/convert/convert';
import { MAPPINGS } from '../core/convert/mappings';
import { Db } from '../core/platform/db';
import { execute } from '../core/ops/registry';
import '../core/ops/modules';
import { fixtureCourse, REPO, tempDir } from './fixtures';

const PYTHON = join(REPO, '.venv/bin/python');
const hasPython = existsSync(PYTHON);

/** The fixture migrated by Python: every document (namespace → key → JSON text), raw namespaces included. */
function pythonUpgrade(folder: string): Record<string, Record<string, string>> {
  const script = `
import json, sys
from throughline import migrations
from throughline.store import Store
store = Store(sys.argv[1])
with store.db:
    store.db.execute('BEGIN IMMEDIATE')
    migrations.upgrade(store)
out = {}
for namespace, key, value in store.db.execute('SELECT namespace, key, value FROM documents'):
    out.setdefault(namespace, {})[key] = value
print(json.dumps(out))
`;
  // Review set ids are local calendar days (datetime.fromtimestamp): give Python the time zone this process uses (bun test
  // runs in UTC), so both compute the same day.
  const env = { ...process.env, TZ: Intl.DateTimeFormat().resolvedOptions().timeZone };
  const run = spawnSync(PYTHON, ['-c', script, folder], { cwd: REPO, encoding: 'utf8', maxBuffer: 1 << 28, env });
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout);
}

/** The converted course's documents, rebuilt from its tables as the converter verifies them. */
function portDocuments(folder: string): Record<string, Map<string, unknown>> {
  const db = new Db(join(folder, 'course.sqlite3'), { readonly: true });
  try {
    const out: Record<string, Map<string, unknown>> = {};
    for (const mapping of MAPPINGS) for (const namespace of mapping.namespaces) out[namespace] = mapping.read(db, namespace);
    return out;
  } finally {
    db.close();
  }
}

const KEPT = ['sources', 'streams', 'interactions', 'lessons', 'web_branches', 'annotations', 'practice_tasks', 'evidence', 'memory'];
const EARLY = ['lessons', 'memory'];

describe('old formats', () => {
  for (const format of [1, 2, 3, 4, 5, 6]) {
    test(`format ${format} converts to what the Python app makes of it`, async () => {
      const base = tempDir();
      const port = fixtureCourse(format, join(base, 'port', 'course'));
      const report = convert(port);
      expect(report.format).toBe(format);
      expect(existsSync(join(port, `backups/course-format-${format}.sqlite3`))).toBe(true);
      for (const [namespace, count] of Object.entries(report.documents))
        if (namespace !== 'review_postponements') expect([namespace, report.verified[namespace]]).toEqual([namespace, namespace === 'course' ? count - 1 : count]);
      const rebuilt = portDocuments(port);
      for (const namespace of KEPT) {
        if (format < 5 && EARLY.includes(namespace)) continue;
        expect([namespace, (rebuilt[namespace]?.size ?? 0) > 0]).toEqual([namespace, true]);
      }

      if (hasPython) {
        // The same fixture at the same path, so stored paths agree.
        const python = pythonUpgrade(fixtureCourse(format, join(base, 'python', 'course')));
        const portText = (s: string) => s.replaceAll(join(base, 'port'), join(base, 'python'));
        for (const [namespace, docs] of Object.entries(python)) {
          if (namespace === 'course') delete docs.schema; // the format marker is PRAGMA user_version now
          const mine = rebuilt[namespace] ?? new Map();
          const raw = MAPPINGS.find((m) => m.namespaces.includes(namespace))?.raw;
          expect([namespace, [...mine.keys()].sort()]).toEqual([namespace, Object.keys(docs).sort()]);
          for (const [key, text] of Object.entries(docs)) {
            const value = mine.get(key);
            // Raw namespaces are compared as parsed JSON: Python and the port may space the frozen text differently,
            // but their contents and key order must match.
            const got = portText(raw ? JSON.stringify(JSON.parse(value as string)) : JSON.stringify(value));
            expect([namespace, key, got]).toEqual([namespace, key, JSON.stringify(JSON.parse(text))]);
          }
        }
      }

      // The converted course answers operations.
      const status = (await execute(port, { op: 'course.status' })) as { course: { title: string } };
      expect(status.course.title).toBeTruthy();
    });
  }

  test('a newer old format is refused as too new, the course untouched', () => {
    const folder = fixtureCourse(7);
    const db = new Db(join(folder, 'course.sqlite3'));
    db.run("UPDATE documents SET value = '{\"version\": 8}' WHERE namespace = 'course' AND key = 'schema'");
    db.close();
    expect(() => convert(folder)).toThrow(ConversionError);
    expect(existsSync(join(folder, 'backups'))).toBe(false);
  });
});
