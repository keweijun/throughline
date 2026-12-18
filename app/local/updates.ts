// Checking for a newer Throughline release and swapping the single-file executable in place
// (ported from throughline/updates.py, replacing the Codex-driven update for 1.0).
//
// 1. `checkUpdate(fresh)` reads the latest version declared on `stable` (or THROUGHLINE_UPDATE_URL), caching a
//    successful answer for 6 hours unless `fresh` is true. A development checkout is never behind.
// 2. `installUpdate(folder, port)` downloads `SHA256SUMS` and `throughline-<os>-<arch>[.exe]` from
//    THROUGHLINE_DOWNLOAD_URL (default: GitHub Releases latest/download), verifies the SHA-256 digest, stages the
//    file beside the running executable, renames the running executable to `<exe>.old`, moves the new executable into
//    place, releases the listening port, starts `<exe> open --port <port> --no-browser`, and exits.
// 3. `cleanupOldExecutable()` removes any leftover `<exe>.old` on startup.
//
// Status persists across the restart in `<stateDir>/update.json` and `<stateDir>/update-result.json`, as before.

import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Hono } from 'hono';
import { OperationError } from '../core/course/records';
import { stateDir } from './host';
import { VERSION } from './version';
import { spawnDetachedWindows } from './win-spawn';

/** Default URL announcing the latest release's version (the `stable` branch, moved forward on each release). */
export const LATEST_URL = 'https://raw.githubusercontent.com/keweijun/throughline/stable/app/package.json';
/** Default base URL serving `throughline-<os>-<arch>[.exe]` and `SHA256SUMS`. */
export const DEFAULT_DOWNLOAD_URL = 'https://github.com/keweijun/throughline/releases/latest/download';

/** How long a successful update check is reused before asking again (6 hours). */
export const KEEP_MS = 6 * 3600 * 1000;
/** An update still marked running after this many seconds is reported as failed. */
export const GIVE_UP_SECONDS = 20 * 60;

export const STATUS = 'update.json';
export const RESULT = 'update-result.json';
export const SCHEMA = 'update-schema.json';
export const LOG = 'update.log';

export interface UpdateCheck {
  version: string;
  latest: string;
  available: boolean;
}

export interface UpdateRecord {
  state: 'running' | 'failed';
  from: string;
  to: string;
  started: number;
  log: string;
  message?: string;
}

export interface UpdateResult {
  ok: boolean;
  version: string;
  message: string;
}

const TOML_VERSION = /^version\s*=\s*"([^"]+)"/m;

let cached: { latest: string; at: number } | null = null;
const activeUpdates = new Set<string>();

/** Clears the cached latest-version lookup (for tests). */
export function clearUpdateCache(): void {
  cached = null;
}

/** True for a development checkout (`development`, `1.0.0-dev`, or a string with no digits). */
export function isDevVersion(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (/^development$/i.test(trimmed) || /(^|[-+.])dev($|[-+.])/i.test(trimmed)) return true;
  return !/\d/.test(trimmed);
}

/** Numeric components of a version string, e.g. `"0.10.2"` -> `[0, 10, 2]`. */
export function versionParts(text: string): number[] {
  return Array.from(text.matchAll(/\d+/g), (m) => Number(m[0]));
}

/** True when `latest` is a later release than `current`; a development checkout is never behind. */
export function newer(latest: string, current: string): boolean {
  if (isDevVersion(current) || isDevVersion(latest)) return false;
  const a = versionParts(latest);
  const b = versionParts(current);
  if (!a.length || !b.length) return false;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av > bv;
  }
  return false;
}

/** Extracts a version string from `package.json`, `pyproject.toml`, or a plain `version = "..."` file. */
export function parseLatestVersion(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim();
    } catch {
      // fall through to regex
    }
  }
  const match = TOML_VERSION.exec(text);
  return match?.[1]?.trim() || null;
}

/** True when running from a compiled Throughline executable rather than `bun` in a source checkout. */
export function isCompiledExecutable(execPath: string = process.execPath): boolean {
  return !/(^|[\\/])bun(\.exe)?$/i.test(execPath);
}

/** Platform target matching `scripts/build.ts` asset names (`linux-x64`, `darwin-arm64`, `windows-x64`, ...). */
export function platformTarget(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
  const os = platform === 'win32' ? 'windows' : platform === 'linux' || platform === 'darwin' ? platform : null;
  const cpu = arch === 'x64' || arch === 'arm64' ? arch : null;
  if (!os || !cpu) throw new OperationError('update_unsupported_platform', `Self-update is not supported on ${platform}-${arch}`);
  return `${os}-${cpu}`;
}

export function assetName(target: string = platformTarget()): string {
  return `throughline-${target}${target.startsWith('windows') ? '.exe' : ''}`;
}

/** Parses a `SHA256SUMS` file (`<hex>  <filename>` or `<hex> *<filename>`) for `asset`. */
export function parseSha256Sums(text: string, asset: string): string | null {
  for (const rawLine of text.split(/\r?\n/)) {
    const match = /^\s*([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(rawLine);
    if (match && match[2] === asset) return match[1].toLowerCase();
  }
  return null;
}

function removeIfExists(path: string): void {
  try {
    if (existsSync(path)) unlinkSync(path);
  } catch {
    // best effort
  }
}

/** Removes a leftover `<exe>.old` left behind by a previous self-update. Returns true if it was removed. */
export function cleanupOldExecutable(execPath: string = process.execPath, options: { allowNonCompiled?: boolean } = {}): boolean {
  if (!options.allowNonCompiled && !isCompiledExecutable(execPath)) return false;
  const old = `${execPath}.old`;
  if (!existsSync(old)) return false;
  try {
    unlinkSync(old);
    return true;
  } catch {
    return false;
  }
}

/** Removes `<exe>.old` now, retrying once after `delayMs` if it still exists (e.g. while the previous Windows process exits). */
export function scheduleOldExecutableCleanup(execPath: string = process.execPath, delayMs = 2000): void {
  if (!isCompiledExecutable(execPath)) return;
  const old = `${execPath}.old`;
  if (!existsSync(old)) return;
  if (!cleanupOldExecutable(execPath) && existsSync(old)) {
    const timer = setTimeout(() => cleanupOldExecutable(execPath), delayMs);
    timer.unref();
  }
}

async function fetchText(url: string, timeoutMs: number): Promise<string> {
  if (url.startsWith('file://')) {
    return readFileSync(fileURLToPath(url), 'utf8').slice(0, 64 * 1024);
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  const text = await response.text();
  return text.slice(0, 64 * 1024);
}

async function fetchBytes(url: string, timeoutMs: number): Promise<Uint8Array> {
  if (url.startsWith('file://')) {
    return new Uint8Array(readFileSync(fileURLToPath(url)));
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  return new Uint8Array(await response.arrayBuffer());
}

export interface CheckOptions {
  url?: string;
  version?: string;
  timeoutMs?: number;
  now?: () => number;
}

/** Fetches the latest declared release version from `THROUGHLINE_UPDATE_URL` or `stable`. */
export async function latestVersion(options: { url?: string; timeoutMs?: number } = {}): Promise<string> {
  const url = options.url ?? (process.env.THROUGHLINE_UPDATE_URL || LATEST_URL);
  let text: string;
  try {
    text = await fetchText(url, options.timeoutMs ?? 10_000);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new OperationError('update_check_failed', `Could not reach GitHub to check for updates (${detail})`);
  }
  const found = parseLatestVersion(text);
  if (!found) throw new OperationError('update_check_failed', 'GitHub did not say which version is the latest');
  return found;
}

/** Compares the current version with the latest release; reuses a found version for 6 hours unless `fresh`. Failures are not kept. */
export async function checkUpdate(fresh = false, options: CheckOptions = {}): Promise<UpdateCheck> {
  const now = options.now ?? (() => performance.now());
  if (fresh || !cached || now() - cached.at >= KEEP_MS) {
    const latest = await latestVersion({ url: options.url, timeoutMs: options.timeoutMs });
    cached = { latest, at: now() };
  }
  const current = options.version ?? VERSION;
  return { version: current, latest: cached.latest, available: newer(cached.latest, current) };
}

function readJsonFile<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeJsonFile(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value), 'utf8');
}

function appendLog(logFile: string, line: string): void {
  try {
    mkdirSync(dirname(logFile), { recursive: true });
    const at = new Date().toISOString().replace('T', ' ').replace('Z', '');
    appendFileSync(logFile, `${at} ${line}\n`, 'utf8');
  } catch {
    // logging never stops the update
  }
}

function markFailed(folder: string, record: UpdateRecord, message: string): UpdateRecord {
  const failed: UpdateRecord = { ...record, state: 'failed', message };
  writeJsonFile(join(folder, STATUS), failed);
  return failed;
}

/** The update last started here: `running`, or `failed` with a reason; `null` once installed or never asked. */
export function updateProgress(folder: string, options: { version?: string; nowSeconds?: () => number } = {}): UpdateRecord | null {
  const record = readJsonFile<UpdateRecord>(join(folder, STATUS));
  if (!record || typeof record !== 'object' || (record.state !== 'running' && record.state !== 'failed')) return null;
  const current = options.version ?? VERSION;
  if (!newer(record.to ?? '', current)) {
    // This host is already on the target version (or newer, or dev): clear status files.
    for (const name of [STATUS, RESULT, SCHEMA]) removeIfExists(join(folder, name));
    return null;
  }
  if (record.state === 'failed') return record;
  const answer = readJsonFile<UpdateResult>(join(folder, RESULT));
  if (answer && typeof answer === 'object' && answer.ok !== true) {
    return markFailed(folder, record, answer.message || `Update finished without installing the new version; see ${record.log}`);
  }
  const nowSeconds = options.nowSeconds ?? (() => Date.now() / 1000);
  if (nowSeconds() - (record.started ?? 0) > GIVE_UP_SECONDS) {
    return markFailed(folder, record, `The update did not finish in ${Math.floor(GIVE_UP_SECONDS / 60)} minutes; see ${record.log}`);
  }
  return record;
}

export interface InstallOptions {
  /** Course name to reopen after restart (optional; library hosts reopen all courses). */
  course?: string | null;
  language?: string;
  /** Overrides for version check / download / executable path (primarily for tests). */
  version?: string;
  updateUrl?: string;
  downloadUrl?: string;
  target?: string;
  executable?: string;
  timeoutMs?: number;
  /** Called right after the binary is swapped and right before spawning `<exe> open`, to release the listening port and host.json. */
  release?: () => Promise<void> | void;
  /** Spawns the restarted executable. Default runs `<exe> open --port <port> --no-browser` detached. */
  spawnRestart?: (exe: string, args: string[], logFile: string) => void;
  /** Called after the new host is spawned so the old process exits cleanly. Default `process.exit(0)`. */
  exit?: () => void;
  /** Set true in tests to wait for the background worker directly via the returned promise. */
  onDone?: (result: UpdateResult) => void;
}

/** In a checkout the program is Bun running cli.ts; a compiled executable needs nothing before its own arguments. */
function restartPrefix(executable?: string): string[] {
  if (executable) return [];
  return /(^|[\\/])bun(\.exe)?$/i.test(process.execPath) ? [join(dirname(fileURLToPath(import.meta.url)), 'cli.ts')] : [];
}

function defaultSpawnRestart(exe: string, args: string[], logFile: string): void {
  mkdirSync(dirname(logFile), { recursive: true });
  if (process.platform === 'win32') {
    spawnDetachedWindows([exe, ...args]).close();
    return;
  }
  const fd = openSync(logFile, 'a');
  const child = Bun.spawn([exe, ...args], {
    stdin: 'ignore',
    stdout: fd,
    stderr: fd,
    windowsHide: true,
    detached: true,
  });
  closeSync(fd);
  child.unref();
}

/** Downloads, verifies, and swaps the binary into place, then restarts `<exe> open --port <port> --no-browser`. */
export async function performBinarySwap(
  folder: string,
  port: number,
  record: UpdateRecord,
  options: InstallOptions = {},
): Promise<UpdateResult> {
  const exe = options.executable ?? process.execPath;
  const target = options.target ?? platformTarget();
  const asset = assetName(target);
  const baseUrl = (options.downloadUrl ?? (process.env.THROUGHLINE_DOWNLOAD_URL || DEFAULT_DOWNLOAD_URL)).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? 120_000;
  const logFile = record.log;
  const exeDir = dirname(exe);
  const staged = join(exeDir, `.${basename(exe)}.update.${process.pid}.tmp`);

  try {
    appendLog(logFile, `Starting update from ${record.from} to ${record.to} (${asset})`);

    // 1. Download SHA256SUMS and locate expected digest.
    const sumsUrl = `${baseUrl}/SHA256SUMS`;
    appendLog(logFile, `Fetching ${sumsUrl}`);
    const sumsText = await fetchText(sumsUrl, Math.min(timeoutMs, 30_000));
    const expected = parseSha256Sums(sumsText, asset);
    if (!expected) throw new Error(`SHA256SUMS does not contain an entry for ${asset}`);

    // 2. Download the new binary and verify its SHA-256 digest before touching the running executable.
    const binUrl = `${baseUrl}/${asset}`;
    appendLog(logFile, `Downloading ${binUrl}`);
    const bytes = await fetchBytes(binUrl, timeoutMs);
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== expected) {
      throw new Error(`Checksum mismatch for ${asset} (expected ${expected}, got ${actual})`);
    }
    appendLog(logFile, `Verified SHA-256 (${bytes.byteLength} bytes)`);

    // 3. Stage the verified binary in the same folder as the running executable so renames are atomic.
    mkdirSync(exeDir, { recursive: true });
    writeFileSync(staged, bytes);
    if (process.platform !== 'win32') chmodSync(staged, 0o755);

    // 4. Rename the running executable to `<exe>.old` and move the new binary into place.
    const oldPath = `${exe}.old`;
    removeIfExists(oldPath);
    let movedOld = false;
    if (existsSync(exe)) {
      renameSync(exe, oldPath);
      movedOld = true;
    }
    try {
      renameSync(staged, exe);
    } catch (error) {
      if (movedOld && existsSync(oldPath) && !existsSync(exe)) {
        try {
          renameSync(oldPath, exe);
        } catch {
          // rollback best effort
        }
      }
      throw error;
    }
    appendLog(logFile, `Swapped executable ${exe} (previous kept at ${oldPath} until restart)`);

    // 5. Record success result, release the current host's port & host.json, and start the new host.
    const result: UpdateResult = { ok: true, version: record.to, message: `Updated Throughline to ${record.to}.` };
    writeJsonFile(join(folder, RESULT), result);

    if (options.release) {
      appendLog(logFile, `Releasing current host on port ${port}`);
      await options.release();
    }

    const restartArgs = ['open', ...(options.course ? [options.course] : []), '--port', String(port), '--no-browser'];
    appendLog(logFile, `Launching ${exe} ${restartArgs.join(' ')}`);
    const spawnRestart = options.spawnRestart ?? defaultSpawnRestart;
    spawnRestart(exe, restartArgs, logFile);

    const exit = options.exit ?? (() => process.exit(0));
    exit();
    return result;
  } catch (error) {
    removeIfExists(staged);
    const detail = error instanceof Error ? error.message : String(error);
    appendLog(logFile, `Update failed: ${detail}`);
    const result: UpdateResult = { ok: false, version: record.from, message: detail };
    writeJsonFile(join(folder, RESULT), result);
    markFailed(folder, record, detail);
    return result;
  }
}

/** Starts a background self-update, writing `.throughline/update.json` and returning its initial running record. */
export async function installUpdate(folder: string, port: number, options: InstallOptions = {}): Promise<UpdateRecord> {
  if (activeUpdates.has(folder) || updateProgress(folder, { version: options.version })?.state === 'running') {
    throw new OperationError('update_running', 'Throughline is already updating');
  }
  const found = await checkUpdate(false, { url: options.updateUrl, version: options.version, timeoutMs: options.timeoutMs });
  if (!found.available) {
    throw new OperationError('update_not_available', 'You have the latest version');
  }
  const exe = options.executable ?? process.execPath;
  if (!options.executable && !isCompiledExecutable(exe)) {
    throw new OperationError('update_not_compiled', 'Self-update is only available in the installed Throughline executable');
  }
  // Validate platform early before claiming the update is running.
  if (!options.target) platformTarget();

  mkdirSync(folder, { recursive: true });
  removeIfExists(join(folder, RESULT));
  const record: UpdateRecord = {
    state: 'running',
    from: found.version,
    to: found.latest,
    started: Date.now() / 1000,
    log: join(folder, LOG),
  };
  writeJsonFile(join(folder, STATUS), record);
  activeUpdates.add(folder);

  void performBinarySwap(folder, port, record, options)
    .then((result) => options.onDone?.(result))
    .finally(() => activeUpdates.delete(folder));

  return record;
}

export interface UpdateRouteOptions {
  stateDir?: string;
  port?: () => number;
  studioBusy?: () => boolean;
  version?: string;
  updateUrl?: string;
  downloadUrl?: string;
  target?: string;
  executable?: string;
  release?: () => Promise<void> | void;
  spawnRestart?: (exe: string, args: string[], logFile: string) => void;
  exit?: () => void;
  onDone?: (result: UpdateResult) => void;
}

/** Mounts `/api/about`, `/api/update`, `GET`/`POST /api/update/install` and `POST /api/restart` on the local server. */
export function updateRoutes(app: Hono<any>, options: UpdateRouteOptions = {}): void {
  const folder = () => options.stateDir ?? stateDir();
  const currentVersion = () => options.version ?? VERSION;

  // Starting Throughline again, as an update does but with the same executable: Settings → About offers it for when
  // something seems stuck, such as a Codex that was updated underneath it. Only a host that can release its port can.
  app.post('/api/restart', async (c) => {
    if (!options.release) return c.json({ error: 'This Throughline cannot restart itself', code: 'restart_unavailable' }, 409);
    if (options.studioBusy?.()) return c.json({ error: 'Codex is working in Studio; restart when it is done', code: 'studio_running' }, 409);
    const port = options.port?.() ?? 8765;
    const logFile = join(folder(), LOG);
    setTimeout(async () => {
      appendLog(logFile, `Restarting on port ${port}`);
      await options.release!();
      (options.spawnRestart ?? defaultSpawnRestart)(options.executable ?? process.execPath, [...restartPrefix(options.executable), 'open', '--port', String(port), '--no-browser'], logFile);
      (options.exit ?? (() => process.exit(0)))();
    }, 50);
    return c.json({ restarting: true });
  });

  app.get('/api/about', (c) => c.json({ version: currentVersion() }));

  app.get('/api/update', async (c) => {
    const raw = c.req.query('fresh');
    const fresh = raw === '1' || raw === 'true';
    try {
      return c.json(await checkUpdate(fresh, { url: options.updateUrl, version: options.version }));
    } catch (error) {
      if (error instanceof OperationError) return c.json({ error: error.message, code: error.code }, 502);
      throw error;
    }
  });

  app.get('/api/update/install', (c) => {
    return c.json({ update: updateProgress(folder(), { version: options.version }) });
  });

  app.post('/api/update/install', async (c) => {
    if (options.studioBusy?.()) {
      return c.json({ error: 'Codex is working in Studio; update when it is done', code: 'studio_running' }, 409);
    }
    const body = (await c.req.json().catch(() => ({}))) as { language?: string; course?: string };
    try {
      const update = await installUpdate(folder(), options.port?.() ?? 8765, {
        course: body.course,
        language: body.language,
        version: options.version,
        updateUrl: options.updateUrl,
        downloadUrl: options.downloadUrl,
        target: options.target,
        executable: options.executable,
        release: options.release,
        spawnRestart: options.spawnRestart,
        exit: options.exit,
        onDone: options.onDone,
      });
      return c.json({ update });
    } catch (error) {
      if (error instanceof OperationError) {
        return c.json({ error: error.message, code: error.code }, error.code === 'update_check_failed' ? 502 : 409);
      }
      throw error;
    }
  });
}
