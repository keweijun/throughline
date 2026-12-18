// Runs the Python app's browser specs (web/tests/*.spec.ts, unchanged) against the new app.
//
//   bun scripts/browser-tests.ts                 every spec whose fixture hosts are all ported (tests/browser/hosts)
//   bun scripts/browser-tests.ts steps reader    the named specs only
//   bun scripts/browser-tests.ts --all           every spec, ported hosts or not
//   bun scripts/browser-tests.ts --list          which specs can run, and which hosts each one still waits for
//   Anything after `--` goes to `playwright test` (for example `-- --grep "check question" --workers 2`).
//
// The specs import './fixture'. They are staged into .browser-tests/tests at the repository root (ignored by git),
// beside a fixture.ts that re-exports app/tests/browser/fixture.ts, with any rewrite-specific skips or narrow rewrites
// in app/tests/browser/adaptations.ts applied on the way so web/tests/*.spec.ts stays untouched. The copy sits two
// levels below the repository like web/tests, so a spec that finds the repository from its own path still does.
// The page is built first (`bun run build:web`); Playwright runs under Node, as before.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { adaptSpec } from '../tests/browser/adaptations';

const APP = resolve(import.meta.dir, '..');
const REPO = resolve(APP, '..');
const SPECS = join(REPO, 'web/tests');
const STAGE = join(REPO, '.browser-tests');
const BROWSER = join(APP, 'tests/browser');
const HOSTS = join(BROWSER, 'hosts');
// Keep rewrite-only cases next to their fixture. Only the staged copy is a .spec.ts so bun test leaves it to Playwright.
const sourcePath = (spec: string) => {
  const local = join(BROWSER, spec.replace(/\.spec\.ts$/, '.browser.ts'));
  return existsSync(local) ? local : join(SPECS, spec);
};

const argv = process.argv.slice(2);
// Everything after `--` is Playwright's. Bun drops a leading `--` (`browser-tests.ts -- --grep x` arrives as
// `--grep x`), so the first flag that is not one of ours also starts Playwright's part.
const OURS = new Set(['--list', '--all']);
let split = argv.indexOf('--');
if (split < 0) split = argv.findIndex((a) => a.startsWith('-') && !OURS.has(a));
const ours = split < 0 ? argv : argv.slice(0, split);
const passed = split < 0 ? [] : argv.slice(argv[split] === '--' ? split + 1 : split);

/** The fixture hosts a spec starts: every course('<module>') it calls. */
function hostsOf(spec: string): string[] {
  const text = readFileSync(sourcePath(spec), 'utf8');
  return [...new Set([...text.matchAll(/course\(\s*'([a-z_]+)'/g)].map((m) => m[1]))];
}

const all = readdirSync(SPECS)
  .filter((f) => f.endsWith('.spec.ts') && !f.startsWith('online-'))
  .concat(readdirSync(BROWSER).filter((f) => f.endsWith('.browser.ts')).map((f) => f.replace('.browser.ts', '.spec.ts')))
  .sort();
const missing = (spec: string) => hostsOf(spec).filter((h) => !existsSync(join(HOSTS, `${h}.ts`)));

if (ours.includes('--list')) {
  for (const spec of all) {
    const waiting = missing(spec);
    console.log(`${waiting.length ? '  waiting' : 'ready    '}  ${spec}${waiting.length ? `  (${waiting.join(', ')})` : ''}`);
  }
  process.exit(0);
}

const named = ours.filter((a) => !a.startsWith('--')).map((n) => (n.endsWith('.spec.ts') ? n : `${n}.spec.ts`));
const chosen = named.length ? named : ours.includes('--all') ? all : all.filter((s) => missing(s).length === 0);
if (!chosen.length) {
  console.log('No spec has all its fixture hosts ported yet (bun scripts/browser-tests.ts --list).');
  process.exit(0);
}

const build = spawnSync('bun', ['run', 'build:web'], { cwd: APP, stdio: ['ignore', 'ignore', 'inherit'] });
if (build.status !== 0) process.exit(build.status ?? 1);

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(join(STAGE, 'tests'), { recursive: true });
for (const spec of chosen) {
  const source = readFileSync(sourcePath(spec), 'utf8');
  writeFileSync(join(STAGE, 'tests', spec), adaptSpec(spec, source));
}
writeFileSync(
  join(STAGE, 'tests/fixture.ts'),
  "// Written by app/scripts/browser-tests.ts: the specs' fixture is the new app's.\nexport * from '../../app/tests/browser/fixture';\n",
);
symlinkSync(join(APP, 'node_modules'), join(STAGE, 'node_modules'), 'junction');
// ES modules, as web/package.json says for the specs where they live.
writeFileSync(join(STAGE, 'package.json'), '{ "private": true, "type": "module" }\n');
// The Python app's Playwright settings (web/playwright.config.ts), with the staged specs.
writeFileSync(
  join(STAGE, 'playwright.config.ts'),
  `import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  fullyParallel: true,
  reporter: 'list',
  retries: process.env.CI ? 1 : 0,
  outputDir: '../app/test-results/browser',
  use: { viewport: { width: 1440, height: 900 }, headless: true },
});
`,
);
const run = spawnSync('npx', ['playwright', 'test', ...passed], { cwd: STAGE, stdio: 'inherit', env: { ...process.env, BUN: process.execPath } });
process.exit(run.status ?? 1);
