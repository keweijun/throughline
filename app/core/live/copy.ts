// The page's live copy of a course: the first load, the changes after it, and bodies loaded on demand.
//
// A live row is its table's typed columns. The `data` column (fields kept from the old format that no column holds:
// key orders, turn metrics, evidence source refs) never goes to the page: a field the page needs becomes a column.
//
// First load: every live table's rows, as arrays of columns (compact), read in one transaction with the `seq` of the
// last change it includes. Changes: the server watches `PRAGMA data_version`, which moves whenever any connection, in
// this process or another (Codex's `throughline` commands), commits; it then reads `changes WHERE seq > last` and sends
// each changed row, read as it is now. A page applies rows in seq order and ignores rows at or below its own seq.

import type { Db, Value } from '../platform/db';
import { LIVE, columnsOf, jsonColumns } from '../db/schema';

export type Table = { columns: string[]; rows: unknown[][] };
export type FirstLoad = { seq: number; tables: Record<string, Table> };
/** One changed row: `row` is null when it was deleted. */
export type RowChange = { seq: number; table: string; key: unknown[]; row: unknown[] | null };

/** Rows the first load leaves out, and how many it sends instead (notes/data.md 4.1). */
const LIMITED: Record<string, string> = {
  // The page shows the most recent interactions; the rest stay on the server.
  interactions: 'SELECT * FROM (SELECT {columns} FROM interactions ORDER BY sequence DESC LIMIT 20) ORDER BY sequence',
};

export class LiveCopy {
  private columns = new Map<string, string[]>();
  private json: Map<string, Set<string>>;
  private selects = new Map<string, string>();

  constructor(private db: Db) {
    this.json = jsonColumns(db);
    for (const [table, pk] of Object.entries(LIVE)) {
      const columns = columnsOf(db, table).filter((c) => c !== 'data');
      this.columns.set(table, columns);
      this.selects.set(table, `SELECT ${columns.join(', ')} FROM ${table} WHERE ${pk.map((c) => `${c} IS ?`).join(' AND ')}`);
    }
  }

  /** A row as the page receives it: column values in table order, JSON columns parsed. */
  private encode(table: string, row: Record<string, Value>): unknown[] {
    const json = this.json.get(table)!;
    return this.columns.get(table)!.map((c) => {
      const value = row[c];
      if (value === null || value === undefined) return null;
      if (json.has(c)) return JSON.parse(value as string);
      if (typeof value === 'bigint') return Number(value);
      return value;
    });
  }

  latestSeq(): number {
    return Number(this.db.get<{ seq: number | null }>('SELECT max(seq) AS seq FROM changes')?.seq ?? 0);
  }

  firstLoad(): FirstLoad {
    return this.db.read(() => {
      const tables: Record<string, Table> = {};
      for (const table of Object.keys(LIVE)) {
        const columns = this.columns.get(table)!.join(', ');
        const rows = this.db.all<Record<string, Value>>((LIMITED[table] ?? `SELECT {columns} FROM ${table}`).replace('{columns}', columns));
        tables[table] = { columns: this.columns.get(table)!, rows: rows.map((r) => this.encode(table, r)) };
      }
      return { seq: this.latestSeq(), tables };
    });
  }

  /** Changes after `seq`, each row read as it is now. Several changes of one row send it once, at its last seq. Null
   * when `seq` is older than the oldest change kept: the page must load again. */
  changesSince(seq: number, limit = 2000): { last: number; more: boolean; changes: RowChange[] } | null {
    return this.db.read(() => {
      const oldest = this.db.get<{ seq: number | null }>('SELECT min(seq) AS seq FROM changes')?.seq;
      if (seq > 0 && oldest !== null && oldest !== undefined && Number(oldest) > seq + 1 && this.trimmedAfter(seq)) return null;
      const rows = this.db.all<{ seq: number; tbl: string; pk: string; op: string }>('SELECT seq, tbl, pk, op FROM changes WHERE seq > ? ORDER BY seq LIMIT ?', seq, limit);
      const last = new Map<string, number>();
      for (const change of rows) last.set(change.tbl + '\n' + change.pk, Number(change.seq));
      const out: RowChange[] = [];
      const lastSeq = rows.length ? Number(rows[rows.length - 1].seq) : seq;
      for (const change of rows) {
        const id = change.tbl + '\n' + change.pk;
        if (last.get(id) !== Number(change.seq) || !LIVE[change.tbl]) continue;
        const key = JSON.parse(change.pk) as Value[];
        const row = this.db.get<Record<string, Value>>(this.selects.get(change.tbl)!, ...key);
        out.push({ seq: Number(change.seq), table: change.tbl, key, row: row ? this.encode(change.tbl, row) : null });
      }
      return { last: lastSeq, more: rows.length === limit, changes: out };
    });
  }

  /** Deletes changes no page can still need: those at or below `below` (the oldest seq a connected page has reached,
   * or the latest when none is connected) and older than `keepSeconds`. A page whose seq is older than what is left
   * gets `reset` and loads again (changesSince). The newest change is always kept, so seqs never restart. Returns how
   * many were deleted. */
  trim(below: number, keepSeconds = 86_400): number {
    const latest = this.latestSeq();
    const limit = Math.min(below, latest - 1);
    if (limit <= 0) return 0;
    return this.db.write(() => this.db.run('DELETE FROM changes WHERE seq <= ? AND at < unixepoch(\'subsec\') - ?', limit, keepSeconds).changes);
  }

  private trimmedAfter(seq: number): boolean {
    return !this.db.get('SELECT 1 FROM changes WHERE seq = ?', seq + 1);
  }
}

/** Watches a course database for commits by any connection and calls `onChange`. Polling `PRAGMA data_version` costs
 * no I/O while nothing changes. */
export class Watcher {
  private version: number;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private db: Db,
    private onChange: () => void,
    private interval = 25,
  ) {
    this.version = db.dataVersion();
  }

  start(): this {
    this.timer = setInterval(() => this.check(), this.interval);
    return this;
  }

  /** Checks now; the server also calls this right after its own writes, so its changes go out without waiting. */
  check(): void {
    let version: number;
    try {
      version = this.db.dataVersion();
    } catch {
      return;
    }
    if (version !== this.version) {
      this.version = version;
      this.onChange();
    }
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
