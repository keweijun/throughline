// Prints the size of the first load of a converted course, per table and in all, raw and gzipped.
import { gzipSync } from 'node:zlib';
import { Db } from '../core/platform/db';
import { LiveCopy } from '../core/live/copy';
const file = process.argv[2];
const db = new Db(file, { readonly: true });
const started = performance.now();
const load = new LiveCopy(db).firstLoad();
const body = JSON.stringify(load);
const ms = performance.now() - started;
const rows = Object.entries(load.tables).map(([t, v]) => [t, v.rows.length, JSON.stringify(v).length] as const).sort((a, b) => b[2] - a[2]);
for (const [t, n, b] of rows) if (n) console.log(t.padEnd(24), String(n).padStart(6), String(b).padStart(9));
console.log(`total ${Buffer.byteLength(body)} bytes, ${gzipSync(body).length} gzipped, built in ${ms.toFixed(0)} ms`);
