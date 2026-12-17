// Compares the prompts the port sends with the Python app's for the same scenario on a copy of a real course.
//
//   bun scripts/compare-prompts.ts <old-format course folder> <scenario>
//
// Copies the folder's course.sqlite3 twice into a temporary folder (the folder itself is never written), runs the
// scenario through the Python app (scripts/python-prompts.py, scripted model) on one copy and through the port on the
// other (converted first), and reports whether every prompt is identical, or the first difference.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { convert } from '../core/convert/convert';
import { Course } from '../core/course/course';
import { Teacher } from '../core/teach/teacher';
import { Scripted, normalise, runScenario } from '../tests/scripted';
import { REPO, tempDir } from '../tests/fixtures';

const [source, scenario] = process.argv.slice(2);
const root = tempDir('compare-');
const [py, ts] = ['python', 'port'].map((name) => {
  const folder = join(root, name);
  mkdirSync(folder);
  copyFileSync(join(source, 'course.sqlite3'), join(folder, 'course.sqlite3'));
  return folder;
});
const run = spawnSync(join(REPO, '.venv/bin/python'), [join(REPO, 'app/scripts/python-prompts.py'), py, scenario], { encoding: 'utf8', maxBuffer: 1 << 28 });
if (run.status !== 0) throw new Error(run.stderr);
const expected = normalise(JSON.parse(run.stdout) as string[]);

convert(ts);
const course = new Course('compare', ts);
const model = new Scripted();
const teacher = new Teacher(course, model);
await runScenario(scenario, teacher, course);
const actual = normalise(model.prompts.map((p) => p.text()));
await teacher.close();
course.close();
writeFileSync(join(root, 'python.json'), JSON.stringify(expected, null, 1));
writeFileSync(join(root, 'port.json'), JSON.stringify(actual, null, 1));
let same = actual.length === expected.length;
for (let i = 0; i < Math.max(actual.length, expected.length); i++) {
  if (actual[i] === expected[i]) continue;
  same = false;
  const a = actual[i] ?? '';
  const e = expected[i] ?? '';
  let at = 0;
  while (at < a.length && a[at] === e[at]) at++;
  console.log(`prompt ${i + 1} differs at character ${at} of ${e.length}:\n  python: …${JSON.stringify(e.slice(Math.max(0, at - 80), at + 80))}\n  port:   …${JSON.stringify(a.slice(Math.max(0, at - 80), at + 80))}`);
  break;
}
console.log(`${scenario}: ${expected.length} Python prompts (${expected.map((p) => p.length).join(', ')} characters), ${actual.length} port prompts: ${same ? 'identical' : 'DIFFERENT'}`);
console.log(`(both sets are in ${resolve(root)})`);
