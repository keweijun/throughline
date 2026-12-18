// A course host whose Studio talks to the scripted App Server in tests/fake-studio.ts. Port of
// tests/studio_browser_fixture.py (its STUDIO_REAL=1, for trying Studio by hand, starts the real Codex here too).
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CodexAgent } from '../../../core/studio/codex-agent';
import { TIMEOUTS } from '../../../core/studio/studio';
import { Launcher } from '../../../local/launcher';
import { localStudio } from '../../../local/seams';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
const library = join(root, 'library');
const course = join(library, 'waves');
mkdirSync(course, { recursive: true });
await execute(course, { op: 'course.init', title: 'Waves' });
await execute(course, { op: 'curriculum.save', concepts: [{ id: 'wave', title: 'Wave superposition' }], route: ['wave'], coverage: [] });
mkdirSync(join(course, 'inputs'));
writeFileSync(join(course, 'inputs', 'waves.md'), '# Waves\n');
// A source Codex links to opens in the reader; any other file it links to opens on the computer (here, nowhere).
writeFileSync(join(course, 'inputs', 'reading.md'), '# Reading\nFirst line.\nThe line Codex links to.\n');
await execute(course, { op: 'source.register', path: join(course, 'inputs', 'reading.md') });
writeFileSync(join(course, 'outline.md'), '# Outline\n');
TIMEOUTS.stop = 1; // a hung fake Codex is restarted without a long wait
const fake = ['bun', resolve(import.meta.dir, '../../fake-studio.ts'), join(root, 'studio.log')];
// Not this computer's opener (Python's Opener(start=lambda command: None)): the server has no opener seam, so a no-op
// xdg-open/open comes first on the PATH the server spawns with.
const bin = join(root, 'bin');
mkdirSync(bin);
for (const name of ['xdg-open', 'open']) {
  writeFileSync(join(bin, name), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, name), 0o755);
}
process.env.PATH = `${bin}:${process.env.PATH}`;
/** Lessons suggest a change to the course, which opens in Studio (ADR 0016). */
serve({
  // serve(course, library_root=library): the course is open first.
  folders: [course],
  library,
  settings: join(root, 'config', 'settings.json'),
  // Not this computer's launcher, so its once-only dialog never covers the library in these tests.
  launcher: new Launcher({ path: join(root, 'no-launcher', 'throughline.desktop'), kind: 'linux' }),
  studio: localStudio(library, new CodexAgent(process.env.STUDIO_REAL ? undefined : fake), join(root, 'config', 'studio.json')),
  models: fakeModel((prompt, turn) => {
    let text = 'A wave.';
    if (!prompt.includes('Practice only')) text += '\n<course-change>{"request":"Add a section on interference after Wave superposition"}</course-change>';
    reply(turn, text);
  }),
});
