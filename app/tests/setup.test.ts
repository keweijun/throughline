import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { SKILL_FILES } from '../local/assets';
import { LIBRARY_MARKER, installSkill, migrate, welcome, writeLibraryAgents } from '../local/setup';
import { Launcher, installLauncher } from '../local/launcher';
import { CodexStatus, result } from '../local/checks';
import { archived, setArchived } from '../local/library/library';
import { fixtureCourse, REPO, tempDir } from './fixtures';

/** Runs `body` with environment variables set, restoring them after. */
async function withEnv<T>(values: Record<string, string>, body: () => Promise<T> | T): Promise<T> {
  const before = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  try {
    return await body();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

function filesUnder(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(folder, join(e.parentPath, e.name)).replaceAll('\\', '/'))
    .sort();
}

describe('setup', () => {
  test('the embedded skill is every file of throughline/skill, byte for byte', () => {
    const skill = join(REPO, 'throughline/skill');
    expect(Object.keys(SKILL_FILES).sort()).toEqual(filesUnder(skill));
    for (const [path, text] of Object.entries(SKILL_FILES)) expect(text).toBe(readFileSync(join(skill, path), 'utf8'));
  });

  test('the skill is installed, replaced, and never over a folder that is not ours', () =>
    withEnv({ THROUGHLINE_SKILLS_DIR: tempDir() }, () => {
      const dir = process.env.THROUGHLINE_SKILLS_DIR!;
      mkdirSync(join(dir, 'guided-learning'));
      writeFileSync(join(dir, 'guided-learning', 'SKILL.md'), '---\nname: guided-learning\n---');
      const installed = installSkill() as { path: string };
      expect(filesUnder(installed.path)).toEqual(Object.keys(SKILL_FILES).sort());
      expect(existsSync(join(dir, 'guided-learning'))).toBe(false);
      writeFileSync(join(installed.path, 'stale.md'), 'old');
      installSkill();
      expect(existsSync(join(installed.path, 'stale.md'))).toBe(false); // replaced whole
      writeFileSync(join(installed.path, 'SKILL.md'), '---\nname: someone-else\n---');
      expect(installSkill()).toHaveProperty('refused');
    }));

  test("the library's AGENTS.md is written only when absent or ours", () => {
    const root = tempDir();
    expect(writeLibraryAgents(root)).toBe(true);
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8').startsWith(LIBRARY_MARKER)).toBe(true);
    writeFileSync(join(root, 'AGENTS.md'), '# My own notes');
    expect(writeLibraryAgents(root)).toBe(false);
    expect(readFileSync(join(root, 'AGENTS.md'), 'utf8')).toBe('# My own notes');
  });

  test('courses move from an old library location, with their archive mark and trash; a name taken stays', async () => {
    const old = join(tempDir(), 'Documents', 'Throughline');
    const root = tempDir();
    fixtureCourse(7, join(old, 'quantum'));
    fixtureCourse(7, join(old, 'optics'));
    fixtureCourse(7, join(root, 'optics')); // already in the new library
    setArchived(old, 'quantum', true);
    mkdirSync(join(old, '.throughline', 'trash', '20261101-120000-abcdef', 'gone'), { recursive: true });
    writeFileSync(join(old, 'AGENTS.md'), LIBRARY_MARKER + '\nold');
    const { moved, skipped } = await migrate(root, [old]);
    expect(moved).toEqual(['quantum']);
    expect(skipped).toEqual([join(old, 'optics')]);
    expect(existsSync(join(root, 'quantum', 'course.sqlite3'))).toBe(true);
    expect(existsSync(join(root, 'quantum', '.moving'))).toBe(false);
    expect(archived(root).has('quantum')).toBe(true);
    expect(existsSync(join(root, '.throughline', 'trash', '20261101-120000-abcdef', 'gone'))).toBe(true);
    expect(existsSync(old)).toBe(true); // optics is still there
  });

  test('the welcome guide names the library and how to open Throughline next time', () => {
    expect(welcome('/home/me/Throughline', null, 'en')).toContain('run `throughline` in a terminal');
    expect(welcome('/x', null, 'zh-CN', true)).toContain('贯学已在浏览器中打开');
  });

  test('the Linux launcher runs `open` with the installed program', async () =>
    withEnv({ XDG_DATA_HOME: tempDir() }, async () => {
      const path = (await installLauncher(['/opt/throughline/throughline'], 'linux'))!;
      const text = readFileSync(path, 'utf8');
      expect(text).toContain('Exec="/opt/throughline/throughline" open');
      expect(existsSync(text.match(/Icon=(.*)/)![1])).toBe(true);
    }));
});

describe('the launcher card', () => {
  test('status, add to desktop, the dock on GNOME', () => {
    const folder = tempDir();
    const path = join(folder, 'throughline.desktop');
    writeFileSync(path, '[Desktop Entry]');
    const calls: string[][] = [];
    let favourites = "['org.gnome.Nautilus.desktop']";
    const launcher = new Launcher({
      path,
      kind: 'linux',
      desktop: join(folder, 'Desktop'),
      start: (c) => calls.push(c),
      output: (c) => {
        calls.push(c);
        if (c[0] !== 'gsettings') return '';
        if (c[1] === 'writable') return 'true';
        if (c[1] === 'get') return favourites;
        if (c[1] === 'set') {
          favourites = c[4];
          return '';
        }
        return '';
      },
    });
    expect(launcher.addToDesktop()).toEqual({ path: join(folder, 'Desktop', 'throughline.desktop') });
    expect(existsSync(join(folder, 'Desktop', 'throughline.desktop'))).toBe(true);
    if (Bun.which('gsettings')) {
      expect(launcher.addToDock()).toEqual({ docked: true });
      expect(favourites).toBe("['org.gnome.Nautilus.desktop', 'throughline.desktop']");
    }
    expect(new Launcher({ path: join(folder, 'none'), kind: 'linux' }).status().exists).toBe(false);
    expect(() => new Launcher({ path: join(folder, 'none'), kind: 'linux' }).addToDesktop()).toThrow('no launcher');
  });
});

describe('the Codex checks', () => {
  test('the probe runs once, in the background, only when Codex is found; Check again runs it again', async () => {
    let probes = 0;
    let found = true;
    const status = new CodexStatus(
      async () => [result('codex', found, found ? 'codex 1.0' : '')],
      async () => (probes++, result('answers', true, '', { model: 'm', seconds: 0.1 })),
    );
    expect((await status.view()).checking).toBe(true);
    await Bun.sleep(10);
    const seen = await status.view();
    expect(seen.checks.map((c) => c.id)).toEqual(['codex', 'answers']);
    expect(probes).toBe(1);
    await status.again();
    await Bun.sleep(10);
    expect(probes).toBe(2);
    found = false;
    expect((await status.view()).checks.map((c) => c.id)).toEqual(['codex']);
  });
});
