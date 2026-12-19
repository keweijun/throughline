// The launcher setup adds, and what the library's "Opening Throughline next time" card does with it
// (throughline/launcher.py and commands.install_launcher, ADR 0017).
//
// The launcher runs `<throughline> open`: the installed single binary, so it needs no Python or PATH. Windows: a Start
// menu shortcut (.lnk, made through PowerShell's WScript.Shell). macOS: Throughline.app in /Applications when writable,
// else ~/Applications, with a tiny script that runs the binary. Linux: a .desktop file in the app menu.
// Add to desktop copies it to the desktop (macOS: a symbolic link, so Launchpad and Spotlight find one Throughline);
// Add to Dock pins it in macOS's Dock or GNOME's favourites. Windows lets no program pin itself.

import { accessSync, chmodSync, constants, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, win32 } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import type { Hono } from 'hono';
import { OperationError } from '../core/course/records';
import { spawnDetached } from '../core/platform/spawn';
import { ICONS } from './assets';

export type Platform = 'nt' | 'darwin' | 'linux';
export const BUNDLE_ID = 'io.github.keweijun.throughline';

export function platform(): Platform {
  return process.platform === 'win32' ? 'nt' : process.platform === 'darwin' ? 'darwin' : 'linux';
}

/** Where a macOS launcher goes when the shared Applications folder is writable; tests set THROUGHLINE_APPLICATIONS. */
export function applications(): string {
  return process.env.THROUGHLINE_APPLICATIONS || '/Applications';
}

function writable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

export function macApplications(): string {
  return writable(applications()) ? applications() : join(homedir(), 'Applications');
}

/** Where this platform's launcher is, or would be once setup adds it. */
export function launcherPath(kind: Platform = platform()): string {
  if (kind === 'nt') return join(process.env.APPDATA || homedir(), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Throughline.lnk');
  if (kind === 'darwin') {
    for (const folder of [applications(), join(homedir(), 'Applications')]) if (existsSync(join(folder, 'Throughline.app'))) return join(folder, 'Throughline.app');
    return join(macApplications(), 'Throughline.app');
  }
  return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'applications', 'throughline.desktop');
}

function oursOnMac(app: string): boolean {
  try {
    return readFileSync(join(app, 'Contents', 'Info.plist'), 'utf8').includes(BUNDLE_ID);
  } catch {
    return false;
  }
}

/** Copies an icon out of the program (in a compiled binary it is embedded) to `target`. */
async function writeIcon(which: keyof typeof ICONS, target: string): Promise<void> {
  mkdirSync(dirname(target), { recursive: true });
  await Bun.write(target, Bun.file(ICONS[which]));
}

export interface WindowsShortcut {
  targetPath: string;
  arguments: string;
}

export interface WindowsShortcutEntry extends WindowsShortcut {
  path: string;
}

const PYTHON_EXE = /^pythonw?(?:\d+(?:\.\d+)*)?\.exe$/;

function asciiJson(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

function normalizeWindowsPath(path: string): string {
  const trimmed = path.trim().replace(/^"+|"+$/g, '').replaceAll('/', '\\');
  if (!trimmed) return '';
  const unc = trimmed.startsWith('\\\\');
  const collapsed = (unc ? '\\\\' : '') + trimmed.slice(unc ? 2 : 0).replace(/\\+/g, '\\');
  const stripped = collapsed.length > 3 || (collapsed.length > 1 && collapsed[1] !== ':') ? collapsed.replace(/\\+$/, '') : collapsed;
  return stripped.toLowerCase();
}

/** Whether a Windows shortcut is an older Throughline launcher that setup should repoint to `installedExe`.
 * Decided strictly from TargetPath and Arguments: never matches shortcuts already pointing at `installedExe`,
 * and never matches unrelated Python or custom shortcuts. */
export function isOldThroughlineShortcut(shortcut: WindowsShortcut, installedExe: string): boolean {
  const target = normalizeWindowsPath(shortcut.targetPath);
  const installed = normalizeWindowsPath(installedExe);
  if (!target || (installed && target === installed)) return false;

  const base = win32.basename(target);
  const tokens = shortcut.arguments.trim().split(/\s+/).filter(Boolean);

  if (PYTHON_EXE.test(base)) {
    return tokens.length === 3 && tokens[0] === '-m' && (tokens[1] === 'throughline' || tokens[1] === 'guided_learning') && tokens[2] === 'open';
  }
  if (base === 'throughline.exe') {
    return tokens.length === 0 || (tokens.length === 1 && tokens[0] === 'open');
  }
  return false;
}

function collectLnkFiles(root: string, maxDepth: number, out: string[]): void {
  if (!root || !existsSync(root)) return;
  const walk = (dir: string, depth: number) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase().endsWith('.lnk')) {
        out.push(full);
      } else if (entry.isDirectory() && depth < maxDepth) {
        walk(full, depth + 1);
      }
    }
  };
  walk(root, 0);
}

/** Per-user Windows locations that hold copies of pinned, Start Menu, Quick Launch, or Desktop `.lnk` shortcuts. */
export function windowsShortcutCandidates(excludePath: string, options: { appData?: string; userProfile?: string } = {}): string[] {
  const appData = options.appData ?? process.env.APPDATA ?? homedir();
  const userProfile = options.userProfile ?? process.env.USERPROFILE ?? homedir();
  const found: string[] = [];

  // Taskbar pins (User Pinned\TaskBar), ImplicitAppShortcuts\<hash>\, legacy User Pinned\StartMenu, and Quick Launch.
  collectLnkFiles(join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch'), 3, found);
  // Per-user Start Menu (including Programs and any user-created subfolders).
  collectLnkFiles(join(appData, 'Microsoft', 'Windows', 'Start Menu'), 4, found);
  // Desktop (non-recursive), including OneDrive-redirected Desktop folders under the user profile.
  collectLnkFiles(join(userProfile, 'Desktop'), 0, found);
  try {
    for (const entry of readdirSync(userProfile, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.toLowerCase().startsWith('onedrive')) {
        collectLnkFiles(join(userProfile, entry.name, 'Desktop'), 0, found);
      }
    }
  } catch {
    // unreadable profile folder
  }

  const exclude = normalizeWindowsPath(excludePath);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const path of found) {
    const key = normalizeWindowsPath(path);
    if (!key || key === exclude || seen.has(key)) continue;
    seen.add(key);
    unique.push(path);
  }
  return unique;
}

function runPowerShellJson<T>(script: string, payload: unknown): T | null {
  try {
    const done = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      input: asciiJson(payload),
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true,
    });
    if (done.status !== 0) return null;
    const encoded = done.stdout.replace(/\s+/g, '');
    if (!encoded) return null;
    return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')) as T;
  } catch {
    return null;
  }
}

function readWindowsShortcuts(paths: string[]): WindowsShortcutEntry[] {
  if (!paths.length) return [];
  const script =
    '$raw = [Console]::In.ReadToEnd();' +
    '$paths = @($raw | ConvertFrom-Json);' +
    '$shell = New-Object -ComObject WScript.Shell;' +
    '$out = New-Object System.Collections.ArrayList;' +
    'foreach ($p in $paths) { if (-not $p) { continue }; try {' +
    '  $s = $shell.CreateShortcut([string]$p);' +
    '  [void]$out.Add([pscustomobject]@{ path = [string]$p; targetPath = [string]$s.TargetPath; arguments = [string]$s.Arguments })' +
    '} catch { } };' +
    "$json = if ($out.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $out.ToArray() -Compress -Depth 3 };" +
    '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))';
  const parsed = runPowerShellJson<WindowsShortcutEntry | WindowsShortcutEntry[]>(script, paths);
  if (!parsed) return [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

function writeWindowsShortcuts(paths: string[], target: string, args: string, icon: string): string[] {
  if (!paths.length) return [];
  const script =
    '$req = [Console]::In.ReadToEnd() | ConvertFrom-Json;' +
    '$shell = New-Object -ComObject WScript.Shell;' +
    '$done = New-Object System.Collections.ArrayList;' +
    'foreach ($p in @($req.paths)) { if (-not $p) { continue }; try {' +
    '  $s = $shell.CreateShortcut([string]$p);' +
    '  $s.TargetPath = [string]$req.target;' +
    '  $s.Arguments = [string]$req.args;' +
    "  $s.IconLocation = ([string]$req.icon) + ',0';" +
    "  if ($s.WorkingDirectory -and -not (Test-Path -LiteralPath $s.WorkingDirectory)) { $s.WorkingDirectory = '' };" +
    '  $s.Save();' +
    '  [void]$done.Add([string]$p)' +
    '} catch { } };' +
    "$json = if ($done.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $done.ToArray() -Compress -Depth 2 };" +
    '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))';
  const parsed = runPowerShellJson<string | string[]>(script, { paths, target, args, icon });
  if (!parsed) return [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

/** Repoints copies of older Throughline shortcuts (taskbar pins, Start Menu copies, Desktop copies) to the current
 * executable, arguments and icon. Best-effort: unreadable or unwritable shortcuts are skipped and never fail setup. */
export function repairWindowsShortcuts(
  options: {
    exclude: string;
    target: string;
    args: string;
    icon: string;
    candidates?: string[];
    read?: (paths: string[]) => WindowsShortcutEntry[];
    write?: (paths: string[], target: string, args: string, icon: string) => string[];
  },
): string[] {
  try {
    const candidates = options.candidates ?? windowsShortcutCandidates(options.exclude);
    if (!candidates.length) return [];
    const read = options.read ?? readWindowsShortcuts;
    const write = options.write ?? writeWindowsShortcuts;
    const entries = read(candidates);
    const toRepair = entries.filter((entry) => isOldThroughlineShortcut(entry, options.target)).map((entry) => entry.path);
    if (!toRepair.length) return [];
    return write(toRepair, options.target, options.args, options.icon);
  } catch {
    return [];
  }
}

/** Adds the app-menu entry that runs `command open`; returns where it was put, or null. `program` is the command line
 * that runs Throughline (the installed binary). */
export async function installLauncher(program: string[], kind: Platform = platform()): Promise<string | null> {
  const quoted = program.map((p) => `"${p}"`).join(' ');
  if (kind === 'nt') {
    const target = launcherPath('nt');
    mkdirSync(dirname(target), { recursive: true });
    const icon = join(dirname(program[0]), 'throughline.ico');
    await writeIcon('ico', icon);
    const script =
      '$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:TL_LNK);' +
      "$s.TargetPath=$env:TL_EXE;$s.Arguments=$env:TL_ARGS;$s.Description='Throughline';" +
      "$s.IconLocation=$env:TL_ICON+',0';$s.Save()";
    const args = [...program.slice(1).map((p) => `"${p}"`), 'open'].join(' ');
    const done = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, TL_LNK: target, TL_EXE: program[0], TL_ARGS: args, TL_ICON: icon },
      windowsHide: true,
    });
    if (done.status !== 0) return null;
    repairWindowsShortcuts({ exclude: target, target: program[0], args, icon });
    return target;
  }
  if (kind === 'darwin') {
    const bundle = join(macApplications(), 'Throughline.app');
    for (const other of [join(applications(), 'Throughline.app'), join(homedir(), 'Applications', 'Throughline.app')])
      if (other !== bundle && oursOnMac(other)) rmSync(other, { recursive: true, force: true }); // one launcher only
    const contents = join(bundle, 'Contents');
    mkdirSync(join(contents, 'MacOS'), { recursive: true });
    writeFileSync(
      join(contents, 'Info.plist'),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Throughline</string>
<key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
<key>CFBundleExecutable</key><string>Throughline</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>throughline</string>
</dict></plist>
`,
    );
    await writeIcon('icns', join(contents, 'Resources', 'throughline.icns'));
    const script = join(contents, 'MacOS', 'Throughline');
    writeFileSync(script, `#!/bin/sh\nexec ${quoted} open\n`);
    chmodSync(script, 0o755);
    return bundle;
  }
  const target = launcherPath('linux');
  mkdirSync(dirname(target), { recursive: true });
  const icon = join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'icons', 'throughline.png');
  await writeIcon('png', icon);
  writeFileSync(
    target,
    `[Desktop Entry]\nType=Application\nName=Throughline\nComment=Study your courses\nExec=${quoted} open\nIcon=${icon}\nTerminal=false\nCategories=Education;\n`,
  );
  return target;
}

function output(command: string[]): string | null {
  try {
    const done = spawnSync(command[0], command.slice(1), { encoding: 'utf8', timeout: 15_000, windowsHide: true });
    return done.status === 0 ? done.stdout.trim() : null;
  } catch {
    return null;
  }
}

const which = (name: string) => !!Bun.which(name);

/** Where the launcher is on this computer, and what the library can do with it. Tests pass their own `start`,
 * `output`, `desktop` and `kind`. */
export class Launcher {
  readonly kindOf: Platform;
  readonly path: string;
  private desktopFolder: string | null;
  private start: (command: string[]) => void;
  private run: (command: string[]) => string | null;
  constructor(options: { path?: string; kind?: Platform; desktop?: string; start?: (command: string[]) => void; output?: (command: string[]) => string | null } = {}) {
    this.kindOf = options.kind ?? platform();
    this.path = options.path ?? launcherPath(this.kindOf);
    this.desktopFolder = options.desktop ?? null;
    this.start = options.start ?? spawnDetached;
    this.run = options.output ?? output;
  }

  kind(): string {
    return this.kindOf === 'darwin' && dirname(this.path) !== applications() ? 'darwin-home' : this.kindOf;
  }

  desktop(): string {
    if (this.desktopFolder) return this.desktopFolder;
    let found: string | null = '';
    if (this.kindOf === 'nt') found = this.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', "[Environment]::GetFolderPath('Desktop')"]);
    else if (this.kindOf === 'linux') found = which('xdg-user-dir') ? this.run(['xdg-user-dir', 'DESKTOP']) : '';
    return found || join(homedir(), 'Desktop');
  }

  status() {
    const exists = existsSync(this.path);
    const dock = exists && this.canDock();
    return { platform: this.kind(), path: this.path, exists, dock, docked: dock && this.docked() };
  }

  private favourites(): string[] | null {
    const found = this.run(['gsettings', 'get', 'org.gnome.shell', 'favorite-apps']);
    if (found === null) return null;
    const list = found.replace(/^@as /, '').trim();
    const apps = [...list.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
    return list.startsWith('[') ? apps : null;
  }

  canDock(): boolean {
    if (this.kindOf === 'darwin') return true;
    if (this.kindOf === 'linux' && which('gsettings')) return this.run(['gsettings', 'writable', 'org.gnome.shell', 'favorite-apps']) === 'true';
    return false;
  }

  docked(): boolean {
    if (this.kindOf === 'darwin') {
      const found = this.run(['defaults', 'read', 'com.apple.dock', 'persistent-apps']);
      return found !== null && found.includes(pathToFileURL(this.path).href);
    }
    return (this.favourites() ?? []).includes(basename(this.path));
  }

  private require(): void {
    if (!existsSync(this.path)) throw new OperationError('launcher_missing', 'Throughline has no launcher on this computer yet. Run `throughline setup` to add one.');
  }

  addToDock() {
    this.require();
    if (!this.canDock()) throw new OperationError('cannot_dock', 'Throughline cannot add itself to the dock here; pin it from the app menu.');
    if (this.docked()) return { docked: true };
    if (this.kindOf === 'darwin') {
      const tile =
        '<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key>' +
        `<string>${pathToFileURL(this.path).href}/</string><key>_CFURLStringType</key><integer>15</integer>` +
        '</dict></dict></dict>';
      if (this.run(['defaults', 'write', 'com.apple.dock', 'persistent-apps', '-array-add', tile]) === null) throw new OperationError('cannot_dock', 'The Dock could not be changed.');
      this.start(['killall', 'Dock']);
    } else {
      const apps = this.favourites();
      if (apps === null) throw new OperationError('cannot_dock', 'The dock could not be read.');
      const value = '[' + [...apps, basename(this.path)].map((a) => `'${a}'`).join(', ') + ']';
      if (this.run(['gsettings', 'set', 'org.gnome.shell', 'favorite-apps', value]) === null) throw new OperationError('cannot_dock', 'The dock could not be changed.');
    }
    return { docked: true };
  }

  addToDesktop() {
    this.require();
    const folder = this.desktop();
    mkdirSync(folder, { recursive: true });
    const target = join(folder, basename(this.path));
    if (this.kindOf === 'darwin') {
      let link = false;
      try {
        link = lstatSync(target).isSymbolicLink();
      } catch {
        // not there
      }
      if (link) unlinkSync(target);
      else if (existsSync(target)) throw new OperationError('desktop_taken', `${target} is already on your desktop.`);
      symlinkSync(this.path, target, 'dir');
      return { path: target };
    }
    copyFileSync(this.path, target);
    if (this.kindOf === 'linux') {
      chmodSync(target, 0o755);
      if (which('gio')) this.run(['gio', 'set', target, 'metadata::trusted', 'true']); // GNOME launches it once trusted
    }
    return { path: target };
  }

  show() {
    this.require();
    const command =
      this.kindOf === 'nt' ? ['explorer', `/select,${this.path}`] : this.kindOf === 'darwin' ? ['open', '-R', this.path] : ['xdg-open', dirname(this.path)];
    try {
      this.start(command);
    } catch (error) {
      throw new OperationError('cannot_show', `Could not open ${dirname(this.path)} (${(error as Error).message}).`);
    }
    return { shown: this.path };
  }
}

export function launcherRoutes(app: Hono<any>, launcher: Launcher, dismissed: () => boolean): void {
  app.get('/api/launcher', (c) => c.json({ ...launcher.status(), dismissed: dismissed() }));
  app.post('/api/launcher/desktop', (c) => c.json(launcher.addToDesktop()));
  app.post('/api/launcher/dock', (c) => c.json(launcher.addToDock()));
  app.post('/api/launcher/show', (c) => c.json(launcher.show()));
}
