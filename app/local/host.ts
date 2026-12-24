// The local host's guard and bookkeeping (throughline/server/app.py `guard`, `SignIn`; library.host_key; web.py).
//
// Any program on this computer can reach loopback. The host answers only requests addressed to it by its loopback name
// and port, from its own pages (Origin, Sec-Fetch-Site), and on a shared computer only a command that sends the host
// key (`X-Throughline-Key`) or a browser holding the sign-in cookie, which it gets by opening `/?code=<one-time code>`
// that a command asks for (`POST /api/sign-in`). The key never goes in an address, a browser's history or a log.
//
// The host started by `throughline open` records itself in `<library>/.throughline/host.json` ({pid, port, launch_id})
// for `open` and `stop`, and logs to host.log (rotated at 2 MiB × 3) beside it.

import { appendFileSync, chmodSync, existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Hono, MiddlewareHandler } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { ownDir, defaultRoot } from './library/paths';

export const MAX_BODY = 1024 * 1024;
const LIMITS: [string, number][] = [
  ['/api/library/packages', 4 * 1024 ** 3],
  ['/api/studio/files', 200 * 1024 ** 2],
  ['/api/images', 25 * 1024 ** 2],
];

/** The library's own folder, where host bookkeeping lives. */
export const stateDir = (root: string = defaultRoot()) => ownDir(root);

/** Lets only this user read a file (POSIX modes; on Windows the per-user profile folder already does). */
export function keepPrivate(path: string): void {
  if (process.platform !== 'win32') {
    try {
      chmodSync(path, 0o600);
    } catch {
      // the host still starts
    }
  }
}

/** The key a file holds, or null when it is missing or not a key. */
function storedKey(path: string): string | null {
  try {
    const key = readFileSync(path, 'ascii').trim();
    return /^[0-9a-f]{64}$/.test(key) ? key : null;
  } catch {
    return null;
  }
}

/** The host key: 64 hex characters, kept across launches, readable only by this user. Two first launches at once agree
 * on one: the finished file is linked into place, which fails when the other's is there already (issue #358). */
export function hostKey(root?: string): string {
  const path = join(stateDir(root), 'host.key');
  const stored = storedKey(path);
  if (stored) return stored;
  mkdirSync(dirname(path), { recursive: true });
  const key = randomBytes(32).toString('hex');
  const partial = `${path}.${process.pid}.partial`;
  writeFileSync(partial, '', { mode: 0o600 });
  keepPrivate(partial);
  writeFileSync(partial, key, 'ascii');
  try {
    linkSync(partial, path);
  } catch {
    const other = storedKey(path);
    if (!other) {
      // A damaged key file, or a disk without hard links.
      renameSync(partial, path);
      return key;
    }
    rmSync(partial, { force: true });
    return other;
  }
  rmSync(partial, { force: true });
  return key;
}

/** One-time sign-in codes and the browser cookie's token, derived from the key. */
export class SignIn {
  static LIFETIME_MS = 300_000;
  private codes = new Map<string, number>();
  readonly token: string;
  constructor(readonly key: string) {
    this.token = createHmac('sha256', key).update('throughline-browser').digest('hex');
  }
  issue(): string {
    const now = Date.now();
    for (const [code, until] of this.codes) if (until <= now) this.codes.delete(code);
    const code = randomBytes(16).toString('hex');
    this.codes.set(code, now + SignIn.LIFETIME_MS);
    return code;
  }
  redeem(code: string): boolean {
    const until = this.codes.get(code);
    this.codes.delete(code);
    return until !== undefined && until > Date.now();
  }
  allows(header: string | undefined, cookie: string | undefined): boolean {
    if (header !== undefined) return same(header, this.key);
    return same(cookie ?? '', this.token);
  }
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The guard every request passes, as the Python host's middleware. `port()` is the port the host listens on. */
export function guard(port: () => number, signIn: SignIn | null): MiddlewareHandler {
  return async (c, next) => {
    const path = c.req.path;
    const method = c.req.method;
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const length = Number(c.req.header('content-length') ?? '0');
      const limit = method === 'POST' ? (LIMITS.find(([prefix]) => path === prefix)?.[1] ?? MAX_BODY) : MAX_BODY;
      if (c.req.header('transfer-encoding') || !Number.isFinite(length) || length < 0 || length > limit)
        return c.json({ error: 'Request body must have a bounded Content-Length' }, 413);
    }
    const allowed = [`127.0.0.1:${port()}`, `localhost:${port()}`];
    const origin = c.req.header('origin');
    if (!allowed.includes(c.req.header('host') ?? '') || (origin !== undefined && !allowed.map((h) => 'http://' + h).includes(origin)))
      return c.json({ error: 'Invalid local origin' }, 403);
    // A cross-site page can still send a GET without Origin (an <img>, say); browsers label it with Sec-Fetch-Site.
    const site = c.req.header('sec-fetch-site');
    if (path.startsWith('/api/') && site !== undefined && site !== 'same-origin' && site !== 'none') return c.json({ error: 'Invalid local origin' }, 403);
    if (signIn && path.startsWith('/api/') && path !== '/api/health' && !signIn.allows(c.req.header('x-throughline-key'), getCookie(c, cookieName(port()))))
      return c.json(
        { error: 'This browser is not signed in to Throughline. Open Throughline from its launcher, or run "throughline open".', code: 'not_signed_in' },
        401,
      );
    await next();
    c.res.headers.set('X-Content-Type-Options', 'nosniff');
    if (path.startsWith('/api/')) c.res.headers.set('Cache-Control', 'no-store');
  };
}

/** Cookies ignore the port, and another library's host has its own key. */
export const cookieName = (port: number) => `throughline-${port}`;

const LANGUAGES = ['en', 'zh-CN'];

/** The host's own routes: health, sign-in codes, shutdown, and `/?code=` signing a browser in. */
export function hostRoutes(app: Hono<any>, options: { port: () => number; signIn: SignIn | null; stop: (() => void) | null }) {
  app.get('/api/health', (c) => c.json({ pid: process.pid, launch_id: process.env.THROUGHLINE_LAUNCH_ID ?? null }));
  app.post('/api/sign-in', (c) => c.json({ code: options.signIn ? options.signIn.issue() : null }));
  app.post('/api/shutdown', (c) => {
    if (!options.stop) return c.json({ error: 'This host cannot be stopped from the interface' }, 409);
    setTimeout(options.stop, 50);
    return c.json({ stopping: true });
  });
  app.get('/', async (c, next) => {
    const given = c.req.query('code');
    if (!options.signIn || given === undefined) return next();
    // Sign this browser in and take the code out of the address bar; the language setup ran in stays for the page.
    const language = c.req.query('language');
    if (options.signIn.redeem(given))
      setCookie(c, cookieName(options.port()), options.signIn.token, { maxAge: 400 * 24 * 3600, httpOnly: true, sameSite: 'Strict', path: '/' });
    return c.redirect(language && LANGUAGES.includes(language) ? `/?language=${language}` : '/', 303);
  });
}

// ---- the host record and log --------------------------------------------------------------------------------------

export type HostRecord = { pid: number; port: number; launch_id: string | null };

export const hostRecordPath = (root?: string) => join(stateDir(root), 'host.json');

export function writeHostRecord(port: number, root?: string): void {
  const path = hostRecordPath(root);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ pid: process.pid, port, launch_id: process.env.THROUGHLINE_LAUNCH_ID ?? null }));
}

/** Removes the record if it is this process's. */
export function forgetHostRecord(root?: string): void {
  const path = hostRecordPath(root);
  try {
    if (JSON.parse(readFileSync(path, 'utf8')).pid === process.pid) rmSync(path, { force: true });
  } catch {
    // gone already
  }
}

export function readHostRecord(root?: string): HostRecord | null {
  try {
    return JSON.parse(readFileSync(hostRecordPath(root), 'utf8'));
  } catch {
    return null;
  }
}

export const logPath = (root?: string) => join(stateDir(root), 'host.log');
export const outputPath = (root?: string) => join(stateDir(root), 'host-output.log');
const MAX_LOG = 2 * 1024 * 1024;
const BACKUPS = 3;

/** Appends a line to host.log, rotating it at 2 MiB, keeping three old ones (logs.configure). */
export function hostLog(level: 'INFO' | 'WARNING' | 'ERROR', message: string, root?: string): void {
  const path = logPath(root);
  try {
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path) && statSync(path).size > MAX_LOG) {
      for (let n = BACKUPS - 1; n >= 1; n--) if (existsSync(`${path}.${n}`)) renameSync(`${path}.${n}`, `${path}.${n + 1}`);
      renameSync(path, `${path}.1`);
    }
    const at = new Date().toISOString().replace('T', ' ').replace('Z', '');
    appendFileSync(path, `${at} ${level} throughline: ${message}\n`);
  } catch {
    // logging never stops the host
  }
}
