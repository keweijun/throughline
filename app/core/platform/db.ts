// The course database. One of the four modules that may use Bun-only APIs; everything else talks to `Db`.
import { Database } from 'bun:sqlite';

export type Value = string | number | bigint | boolean | null | Uint8Array;
export type Row = Record<string, Value>;

export class Db {
  readonly raw: Database;

  constructor(path: string, options: { readonly?: boolean; create?: boolean } = {}) {
    if (options.readonly) {
      // On macOS, Apple's libsqlite3 refuses SQLITE_OPEN_READONLY on a cleanly-closed WAL-mode database whose -shm
      // file does not exist (SQLITE_CANTOPEN). Opening readwrite with PRAGMA query_only = ON prevents all writes while
      // letting SQLite open WAL databases; fall back to readonly for read-only files/directories.
      try {
        this.raw = new Database(path, { create: false, readwrite: true });
        this.raw.run('PRAGMA query_only = ON');
      } catch {
        this.raw = new Database(path, { readonly: true });
      }
    } else {
      this.raw = new Database(path, { create: options.create ?? false, readwrite: true });
    }
    this.raw.run('PRAGMA busy_timeout = 30000');
    if (!options.readonly) {
      this.raw.run('PRAGMA synchronous = NORMAL');
      this.raw.run('PRAGMA foreign_keys = ON');
      try {
        // Several processes may race to switch a new file to WAL; Bun can report SQLITE_BUSY even with a timeout. A later
        // connection switches (the mode is stored in the file).
        if (String(this.get<{ journal_mode: string }>('PRAGMA journal_mode')?.journal_mode) !== 'wal') this.raw.run('PRAGMA journal_mode = WAL');
      } catch {
        // busy: see above
      }
    }
  }

  all<T = Row>(sql: string, ...params: Value[]): T[] {
    return this.raw.query(sql).all(...(params as never[])) as T[];
  }

  get<T = Row>(sql: string, ...params: Value[]): T | null {
    return (this.raw.query(sql).get(...(params as never[])) as T | null) ?? null;
  }

  run(sql: string, ...params: Value[]): { changes: number } {
    const result = this.raw.query(sql).run(...(params as never[]));
    return { changes: Number(result.changes) };
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /** Runs `body` in one write transaction (BEGIN IMMEDIATE), so a writer in another process waits rather than fails. */
  write<T>(body: () => T): T {
    this.raw.run('BEGIN IMMEDIATE');
    try {
      const result = body();
      this.raw.run('COMMIT');
      return result;
    } catch (error) {
      this.raw.run('ROLLBACK');
      throw error;
    }
  }

  /** Runs `body` in one read transaction, so what it reads is one consistent state. */
  read<T>(body: () => T): T {
    this.raw.run('BEGIN');
    try {
      return body();
    } finally {
      this.raw.run('COMMIT');
    }
  }

  /** Moves whenever another connection, in this process or another, commits to the file. */
  dataVersion(): number {
    return Number(this.get<{ data_version: number }>('PRAGMA data_version')!.data_version);
  }

  close(): void {
    this.raw.close();
  }
}
