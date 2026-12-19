// Builds the single-file executables (docs/rewrite.md, "Build, install and update"):
//
//   bun scripts/build.ts [--targets linux-x64,windows-x64] [--version 1.2.3] [--out dist/bin] [--skip-web] [--measure]
//
// 1. builds the page (`vite build` into dist/web), unless --skip-web;
// 2. compiles local/cli.ts with `bun build --compile --minify --bytecode` for each target, the page embedded with
//    `--asset=dist/web` (local/page.ts reads it back) and THROUGHLINE_BUILD_VERSION set to package.json's version
//    (or --version, for testing updates between two builds);
// 3. writes SHA256SUMS beside them (`<hex>  <file>`, the format `sha256sum -c` reads), which the install scripts and
//    the self-update verify against, and prints each file's size and gzipped size.
//
// --measure also times the host's own executable: `--version` and a JSON operation, the median of several runs.
// Cross-compiling needs Bun's runtime for each target; Bun downloads it on first use into its cache.

import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import pkg from '../package.json' with { type: 'json' };

/** Every target, as `<os>-<arch>` (the asset names) and Bun's `--target`. */
export const TARGETS: Record<string, string> = {
  'linux-x64': 'bun-linux-x64',
  'linux-arm64': 'bun-linux-arm64',
  'darwin-x64': 'bun-darwin-x64',
  'darwin-arm64': 'bun-darwin-arm64',
  'windows-x64': 'bun-windows-x64',
  'windows-arm64': 'bun-windows-arm64',
};

export const assetName = (target: string) => `throughline-${target}${target.startsWith('windows') ? '.exe' : ''}`;

const APP = resolve(import.meta.dir, '..');

function option(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i < 0 ? undefined : args[i + 1];
}

function run(command: string[], cwd = APP) {
  const result = Bun.spawnSync(command, { cwd, stdout: 'inherit', stderr: 'inherit' });
  if (result.exitCode !== 0) throw new Error(`${command.join(' ')} exited with ${result.exitCode}`);
}

function hostTarget(): string {
  const os = process.platform === 'win32' ? 'windows' : process.platform;
  return `${os}-${process.arch}`;
}

const mb = (bytes: number) => (bytes / 1e6).toFixed(1) + ' MB';

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function timeRuns(command: string[], runs: number, stdin?: string): number {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    const result = Bun.spawnSync(command, { stdin: stdin === undefined ? 'ignore' : Buffer.from(stdin), stdout: 'pipe', stderr: 'pipe' });
    times.push(performance.now() - started);
    if (result.exitCode !== 0) throw new Error(`${command.join(' ')} failed: ${result.stderr.toString()}`);
  }
  return median(times);
}

async function main() {
  const args = process.argv.slice(2);
  const version = option(args, '--version') ?? pkg.version;
  const out = resolve(APP, option(args, '--out') ?? 'dist/bin');
  const targets = (option(args, '--targets') ?? Object.keys(TARGETS).join(',')).split(',').filter(Boolean);
  for (const target of targets) if (!TARGETS[target]) throw new Error(`Unknown target ${target}; known: ${Object.keys(TARGETS).join(', ')}`);

  if (!args.includes('--skip-web')) run([process.execPath, 'run', 'build:web']);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  const sums: string[] = [];
  const rows: string[] = [];
  for (const target of targets) {
    const file = join(out, assetName(target));
    const started = performance.now();
    run([
      process.execPath, 'build', 'local/cli.ts',
      '--compile', '--minify', '--bytecode',
      // --bytecode builds CommonJS by default, which has no top-level await (cli.ts has one).
      '--format=esm',
      `--target=${TARGETS[target]}`,
      `--define=THROUGHLINE_BUILD_VERSION=${JSON.stringify(version)}`,
      '--asset=dist/web',
      // The learner's .env, bunfig.toml or tsconfig.json in the folder Throughline starts in are not ours.
      '--no-compile-autoload-dotenv', '--no-compile-autoload-bunfig',
      `--outfile=${file}`,
    ]);
    const seconds = (performance.now() - started) / 1000;
    const bytes = readFileSync(file);
    sums.push(`${createHash('sha256').update(bytes).digest('hex')}  ${assetName(target)}`);
    rows.push(`${assetName(target).padEnd(32)} ${mb(bytes.length).padStart(9)} ${mb(gzipSync(bytes).length).padStart(9)} gzipped   built in ${seconds.toFixed(1)} s`);
  }
  writeFileSync(join(out, 'SHA256SUMS'), sums.join('\n') + '\n');
  console.log(`\nThroughline ${version} in ${out}:`);
  for (const row of rows) console.log('  ' + row);

  if (args.includes('--measure') && targets.includes(hostTarget())) {
    const exe = join(out, assetName(hostTarget()));
    const scratch = mkdtempSync(join(tmpdir(), 'throughline-measure-'));
    try {
      const version = timeRuns([exe, '--version'], 15);
      const course = join(scratch, 'course');
      timeRuns([exe, '--workspace', course], 1, '{"op":"course.init","title":"Measure"}');
      const status = timeRuns([exe, '--workspace', course], 9, '{"op":"course.status"}');
      console.log(`\nStart-up on ${hostTarget()} (median wall time): --version ${version.toFixed(0)} ms; course.status ${status.toFixed(0)} ms`);
      console.log(`  (${statSync(exe).size} bytes)`);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}

if (import.meta.main) await main();
