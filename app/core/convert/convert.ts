// Converting a course from the old single-table format to the new tables (notes/data.md section 5).
//
//   1. Read every document of `course.sqlite3` (namespace, key, value) and the format from course/schema.
//   2. Bring an older format to 7 in memory (core/convert/upgrades.ts: the six migrations of throughline/migrations.py
//      as steps over the parsed documents). Verification then compares with the upgraded documents, which is what the
//      Python app would have stored on opening the course.
//   3. Write a new file `course.sqlite3.converting` beside the old one: the schema without triggers, every row in one
//      transaction, then the triggers and `PRAGMA user_version`.
//   4. Verify: every document of every namespace is rebuilt from the new rows and compared with the original (JSON
//      values, key order included; snapshots and preparation payloads byte for byte). Any difference stops the
//      conversion and names the namespace and key; the old file is untouched.
//   5. Switch: back up the old file to backups/course-format-<N>.sqlite3 (never overwriting a backup of that format,
//      ADR 0007), then rename the new file over course.sqlite3.

import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join as joinPath } from 'node:path';
import { Db, type Value } from '../platform/db';
import { createSchema, triggersSql, FORMAT } from '../db/schema';
import { MAPPINGS, type Documents, type Mapping, type Writer } from './mappings';
import { upgrade } from './upgrades';

export const CURRENT_OLD_FORMAT = 7;

export class ConversionError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface ConversionReport {
  format: number;
  /** Documents read, per old namespace. */
  documents: Record<string, number>;
  /** Documents rebuilt and found identical, per old namespace. */
  verified: Record<string, number>;
  /** Namespaces kept verbatim because Throughline does not know them. */
  unknown: string[];
  seconds: { read: number; write: number; verify: number; total: number };
  bytes: { before: number; after: number };
  backup: string | null;
  /** Where the converted file is: course.sqlite3 after a switch, the .converting file in a dry run. */
  path: string;
}

/** Whether a course file is in the old format (it has a `documents` table and no user_version). */
export function needsConversion(file: string): boolean {
  const db = new Db(file, { readonly: true });
  try {
    if (Number(db.get<{ user_version: number }>('PRAGMA user_version')!.user_version) >= FORMAT) return false;
    return !!db.get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'documents'");
  } finally {
    db.close();
  }
}

const byNamespace = new Map<string, Mapping>();
for (const mapping of MAPPINGS) for (const namespace of mapping.namespaces) byNamespace.set(namespace, mapping);

/** Old namespaces the code no longer writes: format 4's review postponements, deleted by migration 5. */
const DROPPED = new Set(['review_postponements']);

export function convert(folder: string, options: { dryRun?: boolean; log?: (line: string) => void } = {}): ConversionReport {
  const log = options.log ?? (() => {});
  const started = performance.now();
  const file = joinPath(folder, 'course.sqlite3');
  const target = file + '.converting';
  const before = fileSize(file);

  // 1. Read.
  const old = new Db(file);
  const raw = new Map<string, Map<string, string>>();
  try {
    if (Number(old.get<{ user_version: number }>('PRAGMA user_version')!.user_version) >= FORMAT) throw new ConversionError('already_converted', 'This course is already converted');
    for (const row of old.raw.query('SELECT namespace, key, value FROM documents').iterate() as IterableIterator<{ namespace: string; key: string; value: string }>) {
      let space = raw.get(row.namespace);
      if (!space) raw.set(row.namespace, (space = new Map()));
      space.set(row.key, row.value);
    }
  } catch (error) {
    old.close();
    throw error;
  }
  const schemaText = raw.get('course')?.get('schema');
  const format = schemaText ? Number((JSON.parse(schemaText) as { version?: number }).version ?? 1) : 1;
  const documents: Documents = new Map();
  const counts: Record<string, number> = {};
  for (const [namespace, docs] of raw) {
    counts[namespace] = docs.size;
    const mapping = byNamespace.get(namespace);
    if (mapping?.raw) continue;
    const parsed = new Map<string, unknown>();
    for (const [key, value] of docs) {
      try {
        parsed.set(key, JSON.parse(value));
      } catch {
        old.close();
        throw new ConversionError('invalid_document', `${namespace}/${key} is not valid JSON`);
      }
    }
    documents.set(namespace, parsed);
  }
  const read = performance.now();
  log(`read ${Object.values(counts).reduce((a, b) => a + b, 0)} documents in ${secs(read - started)} s (format ${format})`);

  // 2. Older formats.
  if (format > CURRENT_OLD_FORMAT) {
    old.close();
    throw new ConversionError('course_too_new', `This course was saved by a newer Throughline (format ${format}); update Throughline to open it`);
  }
  if (format < CURRENT_OLD_FORMAT) {
    const textual = new Set([...byNamespace].filter(([, m]) => m.raw).map(([ns]) => ns));
    try {
      upgrade({ docs: documents, text: raw, textual }, format);
    } catch (error) {
      old.close();
      throw new ConversionError('upgrade_failed', `This course (format ${format}) could not be brought to format 7: ${(error as Error).message}`);
    }
    // What the steps changed is the course now: counts and verification follow the upgraded documents.
    for (const [namespace, docs] of documents) {
      if (textual.has(namespace)) continue;
      const space = raw.get(namespace) ?? new Map<string, string>();
      for (const key of [...space.keys()]) if (!docs.has(key)) space.delete(key);
      for (const [key, value] of docs) if (!space.has(key)) space.set(key, JSON.stringify(value));
      raw.set(namespace, space);
    }
    for (const [namespace, docs] of raw) counts[namespace] = docs.size;
  }

  // 3. Write.
  rmSync(target, { force: true });
  rmSync(target + '-journal', { force: true });
  const db = new Db(target, { create: true });
  const writer = insertWriter(db);
  const unknown: string[] = [];
  let backup: string | null = null;
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA foreign_keys = OFF;');
    createSchema(db, false);
    db.exec('BEGIN');
    for (const [namespace, docs] of raw) {
      if (DROPPED.has(namespace)) continue;
      const mapping = byNamespace.get(namespace);
      if (!mapping) {
        unknown.push(namespace);
        for (const [key, value] of docs) writer.insert('legacy_documents', { namespace, key, value });
        continue;
      }
      const values = mapping.raw ? docs : documents.get(namespace)!;
      for (const [key, value] of values) mapping.write(writer, namespace, key, value, documents);
    }
    db.exec('COMMIT');
    // Finalize prepared statements before closing so bun:sqlite releases the OS file handle immediately (required on
    // Windows before renaming course.sqlite3.converting over course.sqlite3).
    writer.close();
    const problems = db.all('PRAGMA foreign_key_check');
    if (problems.length) throw new ConversionError('conversion_failed', `Converted rows break ${problems.length} foreign keys: ${JSON.stringify(problems.slice(0, 3))}`);
    db.exec(triggersSql());
    db.exec(`PRAGMA user_version = ${FORMAT}`);
    const written = performance.now();
    log(`wrote the new tables in ${secs(written - read)} s`);

    // 4. Verify.
    const verified: Record<string, number> = {};
    for (const [namespace, docs] of raw) {
      if (DROPPED.has(namespace)) {
        verified[namespace] = 0;
        continue;
      }
      const mapping = byNamespace.get(namespace);
      const rebuilt = mapping
        ? mapping.read(db, namespace)
        : new Map(db.all<{ key: string; value: string }>('SELECT key, value FROM legacy_documents WHERE namespace = ?', namespace).map((r) => [r.key, r.value]));
      const expectedCount = namespace === 'course' && docs.has('schema') ? docs.size - 1 : docs.size;
      if (rebuilt.size !== expectedCount) throw new ConversionError('verification_failed', `${namespace}: ${docs.size} documents, ${rebuilt.size} rebuilt`);
      for (const [key, value] of docs) {
        if (namespace === 'course' && key === 'schema') continue;
        if (!rebuilt.has(key)) throw new ConversionError('verification_failed', `${namespace}/${key} is missing after conversion`);
        const again = rebuilt.get(key);
        const equal = mapping && !mapping.raw ? JSON.stringify(again) === JSON.stringify(documents.get(namespace)!.get(key)) : again === value;
        if (!equal) throw new ConversionError('verification_failed', `${namespace}/${key} differs after conversion`);
      }
      verified[namespace] = expectedCount;
    }
    const checked = performance.now();
    log(`verified every document in ${secs(checked - written)} s`);
    db.exec('PRAGMA journal_mode = DELETE');
    db.close();
    old.run('PRAGMA wal_checkpoint(TRUNCATE)');

    if (options.dryRun) {
      old.close();
      return report(format, counts, verified, unknown, started, read, written, checked, before, fileSize(target), null, target);
    }

    // 5. Back up and switch.
    const folderOfBackups = joinPath(folder, 'backups');
    mkdirSync(folderOfBackups, { recursive: true });
    backup = joinPath(folderOfBackups, `course-format-${format}.sqlite3`);
    if (!existsSync(backup)) {
      const partial = backup + '.partial';
      rmSync(partial, { force: true });
      old.run('VACUUM INTO ?', partial);
      renameSync(partial, backup);
    }
    old.close();
    // The new file runs in WAL mode; it is switched to it on first open (Db does), after the rename.
    renameSync(target, file);
    for (const suffix of ['-wal', '-shm']) rmSync(file + suffix, { force: true });
    const opened = new Db(file);
    opened.close();
    return report(format, counts, verified, unknown, started, read, written, checked, before, fileSize(file), backup, file);
  } catch (error) {
    try {
      writer.close();
    } catch {
      // already finalized
    }
    try {
      db.close();
    } catch {
      // already closed
    }
    try {
      old.close();
    } catch {
      // already closed
    }
    if (!options.dryRun) {
      try {
        rmSync(target, { force: true });
      } catch {
        // best-effort cleanup; preserve original error
      }
    }
    throw error;
  }
}

function insertWriter(db: Db): Writer & { close(): void } {
  const statements = new Map<string, ReturnType<Db['raw']['prepare']>>();
  return {
    insert(table, values) {
      const columns = Object.keys(values);
      const signature = table + '\n' + columns.join(',');
      let statement = statements.get(signature);
      if (!statement) {
        statement = db.raw.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`);
        statements.set(signature, statement);
      }
      statement.run(...(Object.values(values).map((v) => (v === undefined ? null : v)) as Value[] as never[]));
    },
    close() {
      for (const statement of statements.values()) statement.finalize();
      statements.clear();
    },
  };
}

function fileSize(path: string): number {
  let total = 0;
  for (const suffix of ['', '-wal']) if (existsSync(path + suffix)) total += statSync(path + suffix).size;
  return total;
}

const secs = (ms: number) => (ms / 1000).toFixed(2);

function report(
  format: number,
  documents: Record<string, number>,
  verified: Record<string, number>,
  unknown: string[],
  started: number,
  read: number,
  written: number,
  checked: number,
  before: number,
  after: number,
  backup: string | null,
  path: string,
): ConversionReport {
  const end = performance.now();
  return {
    format,
    documents,
    verified,
    unknown,
    seconds: { read: (read - started) / 1000, write: (written - read) / 1000, verify: (checked - written) / 1000, total: (end - started) / 1000 },
    bytes: { before, after },
    backup,
    path,
  };
}
