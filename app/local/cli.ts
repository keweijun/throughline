// The `throughline` command (throughline/__main__.py, throughline/commands.py).
//
//   throughline --workspace <course folder> | --course <name> [--request <file.json>]
//       Runs one JSON course operation (stdin when no --request) and prints {"ok": true, "result": ...} with exit 0,
//       or {"ok": false, "error": {"code", "message"}} with exit 1. JSON is printed ASCII-escaped, as Python's
//       json.dumps(ensure_ascii=True) does, so a console in any code page can show it.
//   throughline --version
//   throughline setup | open | stop | courses | doctor | export | import ...   (local/commands.ts)
//   throughline                                                                 the same as `throughline open`

import { readFileSync, writeSync } from 'node:fs';
import { execute } from '../core/ops/registry';
import '../core/ops/modules';
import { OperationError } from '../core/course/records';
import { writeGuard } from './library/moving';
import { coursePath, defaultRoot } from './library/paths';
import { cleanupOldExecutable } from './updates';
import { VERSION } from './version';

export const COMMANDS = ['setup', 'open', 'stop', 'courses', 'doctor', 'export', 'import'];
/** Run by `open` and the launcher, not listed in --help. */
const HIDDEN = ['host'];

/** JSON with every non-ASCII character escaped, like Python's json.dumps(..., ensure_ascii=True). */
export function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

/** Python's json.dumps spacing (", " and ": ") with ASCII escapes: what the command printed before, byte for byte for
 * values parsed from JSON. */
export function pyAsciiJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'string') return asciiJson(value);
  if (typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return '[' + value.map(pyAsciiJson).join(', ') + ']';
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
  return '{' + entries.map(([k, v]) => asciiJson(k) + ': ' + pyAsciiJson(v)).join(', ') + '}';
}

function usage(): string {
  return [
    'usage: throughline [-h] [--version] (--workspace WORKSPACE | --course COURSE) [--request REQUEST]',
    '       throughline {setup,open,stop,courses,doctor,export,import} ...',
    '',
    'Execute one JSON course operation, or run setup, open, stop, courses or doctor',
  ].join('\n');
}

export type Output = { out: (text: string) => void; err: (text: string) => void; stdin: () => string };

/** Writes all of `text` to a file descriptor before returning. `process.stdout.write` hands a pipe what fits its buffer
 * (64 KiB on Linux) and queues the rest, and the program exits as soon as the command returns, so an answer longer than
 * that reached a reader cut off: Codex in Studio got half a `curriculum.view`. A pipe whose reader is slow says "try
 * again" (EAGAIN); a reader that has gone away ends the write. */
function writeAll(fd: number, text: string): void {
  const data = Buffer.from(text, 'utf8');
  let at = 0;
  while (at < data.length) {
    try {
      at += writeSync(fd, data, at, data.length - at);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EAGAIN') Bun.sleepSync(1);
      else if (code === 'EPIPE') return;
      else throw error;
    }
  }
}

const processOutput: Output = {
  out: (text) => writeAll(1, text + '\n'),
  err: (text) => writeAll(2, text + '\n'),
  stdin: () => readFileSync(0, 'utf8'),
};

/** Runs the command; resolves with its exit code. */
export async function main(argv: string[], io: Output = processOutput): Promise<number> {
  if (argv.length && (COMMANDS.includes(argv[0]) || HIDDEN.includes(argv[0]))) {
    const { runCommand } = await import('./commands');
    return runCommand(argv, io);
  }
  if (argv.includes('--version')) {
    io.out(VERSION);
    return 0;
  }
  if (argv.includes('-h') || argv.includes('--help')) {
    io.out(usage());
    return 0;
  }
  let workspace: string | undefined;
  let course: string | undefined;
  let requestFile: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const [name, inline] = argv[i].includes('=') ? [argv[i].slice(0, argv[i].indexOf('=')), argv[i].slice(argv[i].indexOf('=') + 1)] : [argv[i], undefined];
    const value = () => inline ?? argv[++i];
    if (name === '--workspace') workspace = value();
    else if (name === '--course') course = value();
    else if (name === '--request') requestFile = value();
    else {
      io.err(usage() + `\nthroughline: error: unrecognized arguments: ${argv.slice(i).join(' ')}`);
      return 2;
    }
  }
  if ((workspace === undefined) === (course === undefined)) {
    io.err(usage() + '\nthroughline: error: one of the arguments --workspace --course is required');
    return 2;
  }
  let response: unknown;
  let code: number;
  try {
    const folder = workspace ?? coursePath(defaultRoot(), course!);
    const raw = requestFile ? readFileSync(requestFile, 'utf8').replace(/^\uFEFF/, '') : io.stdin();
    let request: unknown;
    try {
      request = JSON.parse(raw);
    } catch (error) {
      throw new OperationError('invalid_request', (error as Error).message);
    }
    response = { ok: true, result: await execute(folder, request, { guard: writeGuard }) };
    code = 0;
  } catch (error) {
    if (error instanceof OperationError) response = { ok: false, error: { code: error.code, message: error.message } };
    else if ((error as NodeJS.ErrnoException).code && typeof (error as NodeJS.ErrnoException).errno === 'number')
      response = { ok: false, error: { code: 'invalid_request', message: (error as Error).message } };
    else {
      io.err((error as Error).stack ?? String(error));
      response = { ok: false, error: { code: 'internal_error', message: `${(error as Error).name}: ${(error as Error).message}` } };
    }
    code = 1;
  }
  io.out(pyAsciiJson(response));
  return code;
}

/** The `throughline` program: on its own it opens the app, as the launcher does. */
export async function throughline(argv = process.argv.slice(2)): Promise<number> {
  cleanupOldExecutable();
  // `guided-learning`, the command's name before 0.66, stays installed through 1.x (docs/stability.md) so updates from
  // any 0.x finish; on its own it does not open the app.
  if (calledAs() === 'guided-learning') return main(argv);
  return main(argv.length ? argv : ['open']);
}

/** The name the program was run under: the installed binary or its `guided-learning` link. */
export function calledAs(path = process.argv0 || process.execPath): string {
  // Windows has no symbolic links for this: install.ps1's guided-learning.cmd says so in the environment.
  if (process.env.THROUGHLINE_CALLED_AS) return process.env.THROUGHLINE_CALLED_AS;
  return path.split(/[\\/]/).pop()!.replace(/\.exe$/i, '').toLowerCase();
}

if (import.meta.main) process.exit(await throughline());
