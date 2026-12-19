import { describe, expect, test } from 'bun:test';
import { existsSync, readdirSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';
import { convert, needsConversion, ConversionError } from '../core/convert/convert';
import { Db } from '../core/platform/db';
import { fixtureCourse } from './fixtures';

describe('converting a format-7 course', () => {
  test('every document is rebuilt identically and the old file is kept as a backup', () => {
    const folder = fixtureCourse(7);
    const file = join(folder, 'course.sqlite3');
    expect(needsConversion(file)).toBe(true);
    const report = convert(folder);
    expect(report.format).toBe(7);
    for (const [namespace, count] of Object.entries(report.documents)) {
      expect([namespace, report.verified[namespace]]).toEqual([namespace, namespace === 'course' ? count - 1 : count]);
    }
    expect(report.unknown).toEqual([]);
    expect(existsSync(join(folder, 'backups/course-format-7.sqlite3'))).toBe(true);
    expect(needsConversion(file)).toBe(false);

    const db = new Db(file);
    expect(Number(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version)).toBe(1000);
    // A converted course starts with no changes recorded: the triggers come after the bulk load.
    expect(db.get<{ n: number }>('SELECT count(*) AS n FROM changes')!.n).toBe(0);
    expect(db.get<{ n: number }>('SELECT count(*) AS n FROM sections')!.n).toBe(3);
    const route = db.all<{ id: string }>('SELECT id FROM sections WHERE route_position IS NOT NULL ORDER BY route_position').map((r) => r.id);
    expect(route).toEqual(['paths', 'states', 'outcomes']);
    // Turn texts are bodies: the live row carries their length.
    const turn = db.get<{ text_bytes: number; id: string }>("SELECT id, text_bytes FROM turns WHERE channel = 'mainline' AND status = 'completed' LIMIT 1")!;
    const body = db.get<{ text: string }>('SELECT text FROM turn_texts WHERE turn_id = ?', turn.id)!;
    expect(turn.text_bytes).toBe(Buffer.byteLength(body.text));
    // A write now records a change.
    db.run("UPDATE turns SET title = 'x' WHERE id = ?", turn.id);
    expect(db.all('SELECT tbl, pk, op FROM changes')).toEqual([{ tbl: 'turns', pk: JSON.stringify([turn.id]), op: 'update' }]);
    db.close();
  });

  test('an old Python Throughline refuses the converted course as too new', () => {
    const folder = fixtureCourse(7);
    convert(folder);
    const db = new Database(join(folder, 'course.sqlite3'), { readonly: true });
    expect(db.query("SELECT value FROM documents WHERE namespace = 'course' AND key = 'schema'").get()).toEqual({ value: '{"version": 1000}' });
    db.close();
  });

  test('a dry run leaves the course as it was and releases the converting file handle', () => {
    const folder = fixtureCourse(7);
    const report = convert(folder, { dryRun: true });
    expect(report.path.endsWith('.converting')).toBe(true);
    expect(needsConversion(join(folder, 'course.sqlite3'))).toBe(true);
    expect(existsSync(join(folder, 'backups'))).toBe(false);
    if (process.platform === 'linux') {
      const open = readdirSync('/proc/self/fd').map((fd) => {
        try {
          return readlinkSync(`/proc/self/fd/${fd}`);
        } catch {
          return '';
        }
      });
      expect(open.some((p) => p.includes(report.path))).toBe(false);
    }
  });

  test('unknown namespaces and fields are kept', () => {
    const folder = fixtureCourse(7);
    const db = new Db(join(folder, 'course.sqlite3'));
    db.run("INSERT INTO documents VALUES ('audit_notes', 'a', '{\"x\": [1, 2.5, \"\\u00e9\"]}')");
    const lesson = db.get<{ key: string; value: string }>("SELECT key, value FROM documents WHERE namespace = 'lessons' LIMIT 1")!;
    const value = { surprise: { nested: true }, ...JSON.parse(lesson.value), trailing: 1e21 };
    db.run("UPDATE documents SET value = ? WHERE namespace = 'lessons' AND key = ?", JSON.stringify(value), lesson.key);
    db.close();
    const report = convert(folder);
    expect(report.unknown).toEqual(['audit_notes']);
    const after = new Db(join(folder, 'course.sqlite3'));
    expect(after.get<{ value: string }>("SELECT value FROM legacy_documents WHERE namespace = 'audit_notes'")!.value).toBe('{"x": [1, 2.5, "\\u00e9"]}');
    const data = JSON.parse(after.get<{ data: string }>('SELECT data FROM lessons WHERE id = ?', lesson.key)!.data);
    expect(data.surprise).toEqual({ nested: true });
    after.close();
  });

  test('readonly Db reads a cleanly-closed WAL-mode database without permitting writes', () => {
    const folder = fixtureCourse(7);
    const file = join(folder, 'course.sqlite3');
    // Switch to WAL mode and close cleanly, as Python Throughline does.
    const writer = new Db(file);
    writer.close();
    expect(needsConversion(file)).toBe(true);
    const reader = new Db(file, { readonly: true });
    try {
      expect(reader.get<{ n: number }>('SELECT count(*) AS n FROM documents')!.n).toBeGreaterThan(0);
      expect(() => reader.run("INSERT INTO documents VALUES ('x', 'y', '{}')")).toThrow();
    } finally {
      reader.close();
    }
  });
});
