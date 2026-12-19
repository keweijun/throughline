// `throughline setup` and `throughline doctor` (throughline/commands.py setup, migrate, doctor).
//
// setup: installs or replaces the Codex skill (`$THROUGHLINE_SKILLS_DIR` or ~/.agents/skills/throughline; refuses to
// replace a folder that is not ours; removes the pre-0.5 guided-learning skill), creates the library and its AGENTS.md
// (only if absent or ours), moves courses from earlier default locations, adds the launcher, remembers where Codex is,
// opens the app (unless --no-open) and prints the welcome guide for Codex to show the learner.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Output } from './cli';
import { VERSION } from './version';
import { chosenRoot, defaultRoot, ownDir } from './library/paths';
import { acquireLease, archived, isCourse, setArchived, trashDir } from './library/library';
import { MOVING, moveCourse } from './library/moving';
import { OperationError } from '../core/course/records';
import { findCodex, settingsPath } from '../core/model/codex';
import { writeJson } from './userfiles';
import { SKILL_FILES } from './assets';
import { applications, installLauncher, launcherPath, platform } from './launcher';
import { appUrl, openBrowser, running, selfCommand } from './open';
import { logPath, readHostRecord } from './host';

export const LIBRARY_MARKER = '<!-- Written by throughline setup; rerunning setup replaces this file. -->';
const OUR_MARKERS = [LIBRARY_MARKER, '<!-- Written by guided-learning setup; rerunning setup replaces this file. -->'];

const LAUNCHER_HINTS: Record<string, { en: string; 'zh-CN': string }> = {
  nt: { en: 'search for "Throughline" in the Start menu', 'zh-CN': '在开始菜单中搜索“Throughline”' },
  darwin: { en: 'open Throughline from Launchpad, Spotlight or the Applications folder', 'zh-CN': '从启动台、聚焦搜索或“应用程序”文件夹打开 Throughline' },
  'darwin-home': { en: 'open Throughline from Launchpad, Spotlight, or Applications in your home folder', 'zh-CN': '从启动台、聚焦搜索或个人文件夹中的“应用程序”打开 Throughline' },
  linux: { en: 'open Throughline from your app menu', 'zh-CN': '从应用菜单中打开 Throughline' },
  none: { en: 'run `throughline` in a terminal, or ask Codex "$throughline open"', 'zh-CN': '在终端运行 `throughline`，或在 Codex 中输入“$throughline 打开”' },
};

type Language = 'en' | 'zh-CN';

export function launcherHint(launcher: string | null, language: Language): string {
  let kind = launcher ? platform() : 'none';
  if (kind === 'darwin' && dirname(launcher!) !== applications()) kind = 'darwin-home';
  return LAUNCHER_HINTS[kind][language];
}

/** The short guide setup prints for Codex to show the learner. */
export function welcome(root: string, launcher: string | null, language: Language, opened = false): string {
  const hint = launcherHint(launcher, language);
  if (language === 'zh-CN') {
    const first = opened
      ? 'Throughline 已在浏览器中打开：在课程库中点 **新建课程**（New course），建你的第一门课。'
      : '现在打开 Throughline，在课程库中点 **新建课程**（New course），建你的第一门课。';
    return `## Throughline ${VERSION} 已安装\n\n- Throughline 文件夹：\`${root}\`，每门课程是其中的一个子文件夹。\n- 以后打开 Throughline：${hint}。\n\n${first}`;
  }
  const first = opened
    ? 'Throughline is open in your browser: make your first course from the library with **New course**.'
    : 'Open Throughline now and make your first course from the library with **New course**.';
  return `## Throughline ${VERSION} is installed\n\n- Your Throughline folder: \`${root}\`. Each course is a folder inside it.\n- To open Throughline next time, ${hint}.\n\n${first}`;
}

export const LIBRARY_AGENTS =
  LIBRARY_MARKER +
  `
# Throughline course library

This folder is the learner's Throughline course library. Each subfolder containing \`course.sqlite3\` is one course.

- Use the \`$throughline\` skill for all course work: creating a course, adding files, rebuilding a route, reviewing pages.
- Copy a course's source files into \`<course>/inputs/\` before registering them. Never edit \`course.sqlite3\`, \`sources/\`, \`backups/\` or \`.throughline/\` by hand.
- Courses the learner deleted wait in \`.throughline/trash/\` until they restore them in the app; they are not courses, so never list, open or change them.
- When course work is done, run \`throughline open <course>\` so the learner can study it in the Throughline app.
- Studying happens in the app. If the learner asks to be taught in this chat, open the course in the app instead.

## When the learner has not said what to do

New learners often start with a bare request such as "help me create my first course". Reply briefly, in the learner's language:

1. Throughline turns their own documents (PDFs, Markdown notes, problem sets) into a guided course; Codex builds it here, and they study it in the Throughline app.
2. To create a course, attach the files to this chat or give the folder they are in, and say in a sentence what they want to learn (for example "quantum mechanics up to perturbation theory, for my exam").
3. Codex reads the files and says what it found, then asks a few quick questions with options and a recommendation (goal and deadline, how well they know each prerequisite, with an optional quick check, how much detail, what to emphasize or skip, how they like to learn); "ok" takes the recommendations. It proposes a course name and route that fit the answers, shows what still needs checking, and opens the course in the app.

If they are unsure what to learn, suggest goals that fit their files. Then wait for the files and the goal before building, and follow the \`$throughline\` skill's intake once both are clear.
`;

export function skillsDir(): string {
  return process.env.THROUGHLINE_SKILLS_DIR || join(homedir(), '.agents', 'skills');
}

function ours(folder: string, name: string): boolean {
  try {
    return readFileSync(join(folder, 'SKILL.md'), 'utf8').includes(`name: ${name}`);
  } catch {
    return false;
  }
}

/** Installs the skill from the program's own copy; null with the reason when it refuses. */
export function installSkill(): { path: string } | { refused: string } {
  const target = join(skillsDir(), 'throughline');
  if (existsSync(target) && !ours(target, 'throughline')) return { refused: `Refusing to replace ${target}: it is not the Throughline skill.` };
  const previous = join(skillsDir(), 'guided-learning'); // the skill's name before 0.5
  if (existsSync(previous) && ours(previous, 'guided-learning')) rmSync(previous, { recursive: true, force: true });
  const staging = join(skillsDir(), '.throughline.tmp');
  rmSync(staging, { recursive: true, force: true });
  for (const [path, text] of Object.entries(SKILL_FILES)) {
    mkdirSync(dirname(join(staging, path)), { recursive: true });
    writeFileSync(join(staging, path), text);
  }
  rmSync(target, { recursive: true, force: true });
  renameSync(staging, target);
  return { path: target };
}

export function writeLibraryAgents(root: string): boolean {
  const target = join(root, 'AGENTS.md');
  if (existsSync(target) && !OUR_MARKERS.some((m) => readFileSync(target, 'utf8').startsWith(m))) return false;
  writeFileSync(target, LIBRARY_AGENTS);
  return true;
}

// ---- moving courses from earlier default locations -------------------------------------------------------------------

/** Where earlier versions kept courses by default; none when the learner chose a library. */
export function legacyRoots(): string[] {
  if (chosenRoot()) return [];
  const roots = [join(homedir(), 'Documents', 'Throughline')];
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) roots.push(join(process.env.LOCALAPPDATA, 'guided-learning', 'courses'));
  roots.push(join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'guided-learning', 'courses'));
  return roots;
}

const DISPOSABLE = ['host.json', 'host.log', 'host-output.log', 'library.json', 'library.json.lock', 'imports', 'host-key', 'host.key', 'moving'];
const SHUTDOWN_WAIT_MS = 20_000;

async function free(course: string, deadline: number): Promise<boolean> {
  for (;;) {
    try {
      acquireLease(course).release();
      return true;
    } catch (error) {
      if (!(error instanceof OperationError)) return false;
      if (Date.now() >= deadline) return false;
      await Bun.sleep(200);
    }
  }
}

function moveTrash(old: string, root: string): boolean {
  const source = trashDir(old);
  if (!existsSync(source)) return true;
  const target = trashDir(root);
  let kept = true;
  for (const entry of readdirSync(source).sort()) {
    try {
      mkdirSync(target, { recursive: true });
      if (existsSync(join(target, entry))) {
        kept = false;
        continue;
      }
      renameSync(join(source, entry), join(target, entry));
    } catch {
      kept = false;
    }
  }
  if (kept) {
    try {
      rmdirSync(source);
    } catch {
      // not empty
    }
  }
  return kept;
}

function tidyOwnDir(old: string): void {
  const own = ownDir(old);
  if (!existsSync(own)) return;
  for (const name of readdirSync(own)) if (DISPOSABLE.includes(name) || name.startsWith('host.log.')) rmSync(join(own, name), { recursive: true, force: true });
  try {
    rmdirSync(own);
  } catch {
    // something else is left in it
  }
}

/** Moves courses from earlier default locations into `root`; returns the names moved and the paths left behind. */
export async function migrate(root: string, roots: string[] = legacyRoots()): Promise<{ moved: string[]; skipped: string[] }> {
  const moved: string[] = [];
  const skipped: string[] = [];
  for (const old of roots) {
    if (!existsSync(old) || !statSync(old).isDirectory() || resolve(old) === resolve(root)) continue;
    // A host started from the old location still holds its courses.
    const record = readHostRecord(old);
    if (record) {
      try {
        const key = readFileSync(join(ownDir(old), 'host.key'), 'ascii').trim();
        await fetch(`http://127.0.0.1:${record.port}/api/shutdown`, { method: 'POST', headers: { 'X-Throughline-Key': key }, signal: AbortSignal.timeout(2000) });
      } catch {
        // not running
      }
    }
    const deadline = Date.now() + SHUTDOWN_WAIT_MS;
    let left = false;
    const here: string[] = [];
    for (const name of readdirSync(old).sort()) {
      const course = join(old, name);
      if (!statSync(course).isDirectory() || !isCourse(course)) continue;
      const target = join(root, name);
      if (existsSync(target) || !(await free(course, deadline))) {
        skipped.push(course);
        left = true;
        continue;
      }
      try {
        moveCourse(course, target, 'The course could not be moved');
      } catch {
        skipped.push(course);
        left = true;
        continue;
      }
      rmSync(join(target, MOVING), { force: true });
      here.push(name);
    }
    moved.push(...here);
    const wasArchived = archived(old);
    for (const name of here) if (wasArchived.has(name)) setArchived(root, name, true);
    if (!moveTrash(old, root)) left = true;
    if (left) continue;
    const agents = join(old, 'AGENTS.md');
    if (existsSync(agents) && OUR_MARKERS.some((m) => readFileSync(agents, 'utf8').startsWith(m))) rmSync(agents);
    tidyOwnDir(old);
    try {
      rmdirSync(old);
    } catch {
      // the learner's own files are left
    }
  }
  return { moved, skipped };
}

// ---- remembering Codex ---------------------------------------------------------------------------------------------

/** Saves where setup found codex (CODEX_CLI_PATH or PATH), so a host started without that PATH (from the launcher)
 * still finds it; an npm-installed codex also needs the folder of the `node` this PATH has. */
export function rememberCodex(): string | null {
  const named = process.env.CODEX_CLI_PATH;
  const found = named ? Bun.which(named) || named : Bun.which('codex');
  if (!found || !isAbsolute(resolve(found)) || !existsSync(found)) return null;
  const path = resolve(found);
  let node: string | null = null;
  try {
    const head = readFileSync(path).subarray(0, 4096).toString('latin1');
    const onNode = path.split(/[\\/]/).includes('node_modules') || (head.startsWith('#!') ? head.split('\n')[0].includes('node') : /\.(cmd|bat|ps1)$/i.test(path) && /node/i.test(head));
    if (onNode) node = Bun.which('node');
  } catch {
    // unreadable: saved without node
  }
  try {
    writeJson(settingsPath(), { codex_path: path, codex_path_dirs: node ? [dirname(resolve(node))] : [] });
  } catch {
    return null;
  }
  return path;
}

// ---- the commands ----------------------------------------------------------------------------------------------------

/** The program the launcher runs: the installed binary (or, in a checkout, bun with the entry point). */
function program(): string[] {
  return selfCommand();
}

async function openApp(io: Output, language: Language): Promise<boolean> {
  try {
    const { openCommand } = await import('./open');
    let record = await running();
    if (!record) {
      const code = await openCommand({ port: 8765, browser: false }, { out: () => {}, err: io.err, stdin: () => '' });
      if (code !== 0) return false;
      record = await running();
      if (!record) return false;
    }
    const url = await appUrl(record.port, language);
    io.out(`Throughline is open at ${url}`);
    // With no display, a console browser would take over the terminal Codex is reading.
    if (platform() === 'linux' && !(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) return false;
    openBrowser(url);
    return true;
  } catch (error) {
    io.out(`Throughline could not be opened (${(error as Error).message}); open it with the launcher.`);
    return false;
  }
}

export async function setupCommand(args: { launcher: boolean; open: boolean; language: Language }, io: Output): Promise<number> {
  const skill = installSkill();
  if ('refused' in skill) {
    io.err(skill.refused);
    return 1;
  }
  const root = defaultRoot();
  mkdirSync(root, { recursive: true });
  const wroteAgents = writeLibraryAgents(root);
  const { moved, skipped } = await migrate(root);
  const launcher = args.launcher ? await installLauncher(program()) : null;
  io.out(`Throughline ${VERSION} is ready.`);
  io.out(`Codex skill: ${skill.path}`);
  io.out(`Course library: ${root}`);
  if (moved.length) io.out(`Moved ${moved.length} course(s) into ${root}: ${moved.join(', ')}`);
  for (const path of skipped) io.out(`Left ${path} where it is: a course with that name exists in ${root}, or it is in use.`);
  if (!wroteAgents) io.out(`Kept your own ${join(root, 'AGENTS.md')}; add a note that course work uses the $throughline skill.`);
  if (launcher) io.out(`Launcher: ${launcher}`);
  else if (args.launcher) io.out('Warning: the launcher could not be created; open Throughline with "throughline open".');
  rememberCodex();
  if (!findCodex())
    io.out('Warning: Codex was not found (neither the codex command nor the Codex app); lessons in the interface need it. Set CODEX_CLI_PATH if it is installed somewhere else.');
  const opened = args.open ? await openApp(io, args.language) : false;
  io.out('');
  io.out('Show the learner this welcome guide as written:');
  io.out('');
  io.out(welcome(root, launcher, args.language, opened));
  return 0;
}

export async function doctorCommand(io: Output): Promise<number> {
  const { codexChecks, codexAnswers, probeModel } = await import('./checks');
  const { TeacherSettings } = await import('./settings');
  const root = defaultRoot();
  const launcher = launcherPath();
  const host = await running();
  io.out(`Throughline ${VERSION}`);
  io.out(`  ${process.platform} ${process.arch}, Bun ${Bun.version} (${process.execPath})`);
  io.out(`  Host log: ${logPath()}`);
  const found = await codexChecks();
  const rows: [boolean | null, string, string, string][] = found.map((c) => [c.ok, c.label, c.detail || (c.ok ? 'found' : 'not found'), c.fix]);
  if (found.every((c) => c.ok)) {
    io.out('  Asking Codex for a one-word reply...');
    let settings: InstanceType<typeof TeacherSettings> | null = null;
    try {
      settings = new TeacherSettings();
    } catch {
      settings = null;
    }
    const answer = await codexAnswers(await probeModel(settings));
    const said = answer.ok ? `${answer.model} replied in ${answer.seconds} s` : `${answer.detail} (${answer.model}, ${answer.seconds} s)`;
    rows.push([answer.ok, answer.label, said, answer.fix]);
  }
  rows.push(
    [existsSync(root) && statSync(root).isDirectory(), 'Course library', root, 'Run `throughline setup`'],
    [existsSync(launcher), 'Launcher', launcher, 'Run `throughline setup`'],
    [null, 'Throughline', host ? `running at http://127.0.0.1:${host.port}/` : 'not running', ''],
  );
  for (const [ok, label, detail, fix] of rows) {
    io.out(`  ${ok ? 'ok  ' : ok === null ? '--  ' : 'FAIL'}  ${label}: ${detail}`);
    if (ok === false && fix) io.out(`        ${fix}`);
  }
  return rows.some(([ok]) => ok === false) ? 1 : 0;
}
