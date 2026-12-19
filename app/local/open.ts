// `throughline open` and `throughline stop`, and the host `open` starts (throughline/commands.py open_course, stop;
// throughline/web.py).
//
// `open` reuses the recorded host if it still answers (health, then a sign-in code for the current key), or starts one:
// this same program, run detached as `throughline host --port N --record`, with a launch id it waits to see in
// host.json. The host listens on loopback, guarded by the host key (local/host.ts). `open <course>` asks it to open the
// course (converting it first if needed), then prints the address with a one-time sign-in code and opens the browser.
// `stop` asks the recorded host to shut down; a host that turns the key away is ended by its pid, as before.

import { closeSync, mkdirSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Output } from './cli';
import { VERSION } from './version';
import { scheduleOldExecutableCleanup } from './updates';
import { spawnDetachedWindows } from './win-spawn';
import { defaultRoot } from './library/paths';
import {
  forgetHostRecord,
  hostKey,
  hostLog,
  logPath,
  outputPath,
  readHostRecord,
  SignIn,
  writeHostRecord,
  keepPrivate,
  type HostRecord,
} from './host';

const LANGUAGES = ['en', 'zh-CN'];

/** The program that runs this command: the compiled binary, or `bun local/cli.ts` in a checkout. */
export function selfCommand(): string[] {
  const exe = process.execPath;
  const compiled = !/(^|[\\/])bun(\.exe)?$/i.test(exe);
  return compiled ? [exe] : [exe, join(import.meta.dir, 'cli.ts')];
}

async function call(port: number, method: string, path: string, body?: unknown, options: { timeout?: number; key?: string } = {}): Promise<any> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { 'X-Throughline-Key': options.key ?? hostKey(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout((options.timeout ?? 2) * 1000),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : {};
  if (!response.ok) throw Object.assign(new Error(data.error ?? `HTTP ${response.status}`), { status: response.status, data });
  return data;
}

/** The host started by `open`, if it still answers on its recorded port. */
export async function running(): Promise<HostRecord | null> {
  const record = readHostRecord();
  if (!record) return null;
  try {
    const health = await call(record.port, 'GET', '/api/health');
    return health.pid === record.pid ? record : null;
  } catch {
    return null;
  }
}

/** Whether the host gives this key a sign-in code. A busy host that does not answer in time counts as current. */
async function acceptsKey(record: HostRecord): Promise<boolean> {
  try {
    await call(record.port, 'POST', '/api/sign-in', {});
    return true;
  } catch (error) {
    const status = (error as { status?: number }).status;
    return status === undefined || ![401, 403, 404, 405].includes(status);
  }
}

async function gone(record: HostRecord, seconds: number): Promise<boolean> {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const now = await running();
    if (!now || now.pid !== record.pid) return true;
    await Bun.sleep(200);
  }
  return false;
}

/** Stops a host that turns the current key away (an older version's): by request, else by ending its process when its
 * health still names the recorded pid. */
async function stopOther(record: HostRecord): Promise<void> {
  let refused = false;
  try {
    await call(record.port, 'POST', '/api/shutdown', {});
  } catch (error) {
    refused = (error as { status?: number }).status !== undefined;
  }
  if (await gone(record, refused ? 0.2 : 10)) return;
  try {
    const health = await call(record.port, 'GET', '/api/health');
    if (Number.isInteger(record.pid) && health.pid === record.pid) {
      process.kill(record.pid, 'SIGTERM');
      await gone(record, 10);
    }
  } catch {
    // it went
  }
}

/** The recorded host, if it is one this version can use; an older one is stopped so a current one can start. */
async function current(): Promise<HostRecord | null> {
  let record = await running();
  if (record && !(await acceptsKey(record))) {
    await stopOther(record);
    record = await running();
    if (record && !(await acceptsKey(record)))
      throw new Error(`An older learning host still runs (process ${record.pid}) and would not stop; end it, or restart the computer, and open Throughline again.`);
  }
  return record;
}

async function spawnHost(port: number): Promise<HostRecord | null> {
  const output = outputPath();
  mkdirSync(dirname(output), { recursive: true });
  const launch = crypto.randomUUID();
  const argv = [...selfCommand(), 'host', '--port', String(port), '--record'];
  if (process.platform === 'win32') {
    const child = spawnDetachedWindows(argv, { THROUGHLINE_LAUNCH_ID: launch });
    try {
      const end = Date.now() + 30_000;
      while (Date.now() < end) {
        const record = await running();
        if (record?.launch_id === launch) return record;
        if (child.exited()) return null;
        await Bun.sleep(200);
      }
      child.kill();
      return null;
    } finally {
      child.close();
    }
  }
  const fd = openSync(output, 'w', 0o600);
  keepPrivate(output);
  const child = Bun.spawn(argv, {
    stdin: 'ignore',
    stdout: fd,
    stderr: fd,
    env: { ...process.env, THROUGHLINE_LAUNCH_ID: launch },
    windowsHide: true,
    detached: true,
  });
  closeSync(fd);
  child.unref();
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    const record = await running();
    if (record?.launch_id === launch) return record;
    if (child.exitCode !== null) return null;
    await Bun.sleep(200);
  }
  child.kill();
  return null;
}

/** The address that opens the library and signs the browser in, with a one-time code. */
export async function appUrl(port: number, language?: string): Promise<string> {
  let code: string | null = null;
  try {
    code = (await call(port, 'POST', '/api/sign-in', {})).code ?? null;
  } catch {
    code = null;
  }
  const query = [...(code ? [`code=${code}`] : []), ...(language && LANGUAGES.includes(language) ? [`language=${language}`] : [])].join('&');
  return `http://127.0.0.1:${port}/` + (query ? `?${query}` : '');
}

/** Opens a URL in the default browser. */
export function openBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      const rundll = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
      spawnDetachedWindows([rundll, 'url.dll,FileProtocolHandler', url]).close();
      return;
    }
    const command = process.platform === 'darwin' ? ['open', url] : ['xdg-open', url];
    Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', windowsHide: true }).unref();
  } catch {
    // the address is printed
  }
}

/** The host this launch started, or one that started meanwhile on the port asked for. Two `open`s at once (an update
 * restarting itself on its port while a learner opens the launcher, say) both find no host and both start one: the
 * one that does not get the port must not start a second host elsewhere, or there would be two, and the record would
 * name only the last. So when the asked-for port is taken, the host that took it is used if it answers. */
async function startOrJoin(port: number): Promise<HostRecord | null> {
  const started = await spawnHost(port);
  if (started) return started;
  if (port) {
    const end = Date.now() + 5_000;
    while (Date.now() < end) {
      const record = await running();
      if (record && record.port === port) return record;
      await Bun.sleep(200);
    }
  }
  return spawnHost(0);
}

export async function openCommand(args: { course?: string; port: number; browser: boolean }, io: Output): Promise<number> {
  let record: HostRecord | null;
  try {
    record = (await current()) ?? (await startOrJoin(args.port));
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
  if (!record) {
    io.err(`The learning host did not start; see ${outputPath()} and ${logPath()}.`);
    return 1;
  }
  if (args.course) {
    try {
      await call(record.port, 'POST', '/api/library/open', { name: args.course }, { timeout: 600 });
    } catch (error) {
      io.err((error as Error).message || 'The learning host did not answer.');
      return 1;
    }
  }
  const url = await appUrl(record.port);
  io.out(`Throughline is open at ${url}`);
  if (args.browser) openBrowser(url);
  return 0;
}

export async function stopCommand(io: Output): Promise<number> {
  const record = await running();
  if (record && !(await acceptsKey(record))) {
    await stopOther(record);
    if (await running()) {
      io.err(`An older learning host still runs (process ${record.pid}) and would not stop; end it, or restart the computer.`);
      return 1;
    }
    io.out('The learning host has stopped.');
    return 0;
  }
  if (!record) {
    io.out('No learning host is running.');
    return 0;
  }
  try {
    await call(record.port, 'POST', '/api/shutdown', {});
  } catch (error) {
    if ((error as { status?: number }).status !== undefined) {
      io.err((error as Error).message);
      return 1;
    }
    io.out('No learning host is running.');
    return 0;
  }
  io.out('The learning host is stopping.');
  return 0;
}

/** `throughline host`: the learning host itself (throughline/web.py), as `open` starts it. Not in --help: the
 * launcher and `open` run it. */
export async function hostCommand(argv: string[], io: Output): Promise<number> {
  scheduleOldExecutableCleanup();
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const record = argv.includes('--record');
  const port = Number(flag('--port') ?? 8765);
  const library = flag('--library') ?? defaultRoot();
  const { startServer } = await import('./serve');
  const { TeacherSettings } = await import('./settings');
  const { localStudio } = await import('./seams');
  const settings = new TeacherSettings(flag('--config'), { model: flag('--model'), small_model: flag('--small-model'), effort: flag('--effort'), small_effort: flag('--small-effort') });
  const signIn = new SignIn(hostKey());
  let stopping: (() => Promise<void>) | null = null;
  let releasing: (() => Promise<void>) | null = null;
  const tryListen = (p: number) =>
    startServer({
      folders: [],
      library,
      settings,
      studio: localStudio(library),
      port: p,
      host: { signIn, onStop: () => void stopping?.(), release: () => releasing?.() ?? Promise.resolve() },
    });
  let started;
  try {
    started = tryListen(port);
  } catch (error) {
    io.err(`Port ${port} is busy (${(error as Error).message})`);
    return 1;
  }
  releasing = async () => {
    hostLog('INFO', 'Throughline restarting');
    await started.stop();
    if (record) forgetHostRecord();
  };
  stopping = async () => {
    hostLog('INFO', 'Throughline stopping');
    await started.stop();
    if (record) forgetHostRecord();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stopping?.());
  process.on('SIGINT', () => void stopping?.());
  if (record) {
    writeHostRecord(started.port);
    hostLog('INFO', `Throughline ${VERSION} started on port ${started.port}`);
    io.out(`Learning interface: http://127.0.0.1:${started.port}/`);
  } else {
    io.out(`Learning interface: http://127.0.0.1:${started.port}/?code=${signIn.issue()}`);
  }
  // Keep running until stopped.
  await new Promise(() => {});
  return 0;
}
