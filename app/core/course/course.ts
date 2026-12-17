// One open course: its database, its records, its live copy, and the write path every operation takes.
//
// How an operation is written: a function of (Records, Plan, request) in core/course or core/teach that reads and
// writes records synchronously, called through `course.write(...)`, which runs it in one BEGIN IMMEDIATE transaction
// and then tells the live copy to send the changed rows at once (the triggers have recorded them). Nothing awaits
// inside a write, so operations of one server never interleave; another process (Codex's `throughline` command) waits
// on the database lock.

import { join } from 'node:path';
import { Db } from '../platform/db';
import { Records } from './records';
import { readModel, type Plan } from './operations';
import { LiveCopy, Watcher, type RowChange } from '../live/copy';

export type CourseEvent =
  | { type: 'rows'; changes: RowChange[] }
  | { type: 'delta'; turn: string; attempt: number; sequence: number; text: string }
  | { type: 'reset' };

export class Course {
  readonly db: Db;
  readonly records: Records;
  readonly live: LiveCopy;
  private watcher: Watcher;
  private planCache: { key: string; plan: Plan } | null = null;
  private listeners = new Set<(event: CourseEvent) => void>();
  private sent: number;

  constructor(
    readonly key: string,
    readonly folder: string,
  ) {
    this.db = new Db(join(folder, 'course.sqlite3'));
    this.records = new Records(this.db);
    this.live = new LiveCopy(this.db);
    this.sent = this.live.latestSeq();
    this.watcher = new Watcher(this.db, () => this.flush()).start();
  }

  /** The course plan, read again only when it changed. A plan write stores a new "~version" in the plan's head (and
   * touches the updated_at of sections it changes), which this key notices. */
  plan(): Plan {
    const key = JSON.stringify(
      this.db.get(
        `SELECT (SELECT max(updated_at) || ':' || count(*) FROM sections) AS s, (SELECT count(*) FROM chapters) AS c, (SELECT count(*) FROM coverage) AS v, (SELECT length(value) || ':' || coalesce(json_extract(value, '$."~version"'), '') FROM course_settings WHERE key = '~curriculum') AS h`,
      ),
    );
    if (this.planCache?.key !== key) this.planCache = { key, plan: readModel(this.records) };
    return this.planCache.plan;
  }

  /** Runs an operation in one write transaction, then sends its changes. */
  write<T>(operation: (records: Records, plan: Plan) => T): T {
    const result = this.db.write(() => operation(this.records, this.plan()));
    this.flush();
    return result;
  }

  read<T>(operation: (records: Records, plan: Plan) => T): T {
    return this.db.read(() => operation(this.records, this.plan()));
  }

  subscribe(listener: (event: CourseEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  publish(event: CourseEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  /** The seq of the last change sent to subscribers. */
  get seq(): number {
    return this.sent;
  }

  /** Sends rows changed since the last flush: this server's writes and other processes' alike. */
  flush(): void {
    for (;;) {
      const batch = this.live.changesSince(this.sent);
      if (batch === null) {
        this.sent = this.live.latestSeq();
        this.publish({ type: 'reset' });
        return;
      }
      this.sent = batch.last;
      if (batch.changes.length) this.publish({ type: 'rows', changes: batch.changes });
      if (!batch.more) return;
    }
  }

  close(): void {
    this.watcher.stop();
    this.db.close();
  }
}
