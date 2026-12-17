// Run as a separate process by live.test.ts: writes to a course the way Codex's `throughline` command would.
import { Database } from 'bun:sqlite';
const [file, id] = process.argv.slice(2);
const db = new Database(file);
db.run('PRAGMA busy_timeout = 30000');
db.run('BEGIN IMMEDIATE');
db.run("INSERT INTO memory_entries (id, kind, status, text, created_at) VALUES (?, 'preference', 'suggested', 'Shorter steps', 1)", [id]);
db.run("UPDATE sections SET title = title || ' (revised)' WHERE route_position = 0");
db.run('COMMIT');
db.close();
