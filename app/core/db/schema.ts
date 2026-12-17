// The schema and the live tables. A live table gets three triggers that record each row change in `changes`; the
// server sends whole rows of these tables to the page (core/live).
import type { Db } from '../platform/db';
import schemaSql from './schema.sql' with { type: 'text' };

export const FORMAT = 1000;
export const SCHEMA = schemaSql;

/** Live tables and their primary-key columns, in the order the page receives them. */
export const LIVE: Record<string, string[]> = {
  course_settings: ['key'],
  chapters: ['id'],
  sections: ['id'],
  sources: ['id'],
  source_revisions: ['source_id', 'revision'],
  turns: ['id'],
  lessons: ['id'],
  lesson_steps: ['lesson_id', 'position'],
  interactions: ['id'],
  exercises: ['id'],
  practice_jobs: ['id'],
  evidence: ['id'],
  side_questions: ['id'],
  side_question_replies: ['question_id', 'position'],
  annotations: ['id'],
  memory_entries: ['id'],
  memory_requests: ['id'],
  key_points: ['section_id'],
  chapter_sheets: ['chapter_id'],
  review_sets: ['id'],
  review_warm_ups: ['section_id'],
  drill_sessions: ['id'],
  drill_turns: ['session_id', 'position'],
  sheets: ['id'],
  handoffs: ['id'],
  course_changes: ['id'],
  chapter_builds: ['chapter_id'],
  preparation_jobs: ['id'],
  deferred_explanations: ['id'],
};

export function triggersSql(): string {
  return Object.entries(LIVE)
    .map(([table, pk]) => {
      const key = (row: string) => `json_array(${pk.map((c) => `${row}.${c}`).join(', ')})`;
      return [
        `CREATE TRIGGER ${table}_ai AFTER INSERT ON ${table} BEGIN INSERT INTO changes (tbl, pk, op) VALUES ('${table}', ${key('NEW')}, 'insert'); END;`,
        // An update that changes the key is a delete of the old key and an insert of the new one.
        `CREATE TRIGGER ${table}_au AFTER UPDATE ON ${table} BEGIN INSERT INTO changes (tbl, pk, op) SELECT '${table}', ${key('OLD')}, 'delete' WHERE ${key('OLD')} IS NOT ${key('NEW')}; INSERT INTO changes (tbl, pk, op) VALUES ('${table}', ${key('NEW')}, 'update'); END;`,
        `CREATE TRIGGER ${table}_ad AFTER DELETE ON ${table} BEGIN INSERT INTO changes (tbl, pk, op) VALUES ('${table}', ${key('OLD')}, 'delete'); END;`,
      ].join('\n');
    })
    .join('\n');
}

/** Creates the schema in an empty database. `triggers` false leaves them out, for a bulk load that adds them after. */
export function createSchema(db: Db, triggers = true): void {
  db.exec(SCHEMA);
  if (triggers) db.exec(triggersSql());
  db.exec(`PRAGMA user_version = ${FORMAT}`);
}

/** The columns of each table holding JSON, read from the schema's json_valid checks, so rows can be sent with those
 * values embedded as JSON rather than as strings. */
export function jsonColumns(db: Db): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const { name, sql } of db.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL")) {
    const columns = new Set<string>();
    for (const match of sql.matchAll(/json_valid\((\w+)\)/g)) columns.add(match[1]);
    found.set(name, columns);
  }
  return found;
}

export function columnsOf(db: Db, table: string): string[] {
  return db.all<{ name: string }>(`SELECT name FROM pragma_table_info('${table}')`).map((c) => c.name);
}
