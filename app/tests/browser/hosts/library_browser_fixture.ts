// A course library with two courses and one being built. Port of tests/library_browser_fixture.py.
import { join } from 'node:path';
import { CodexAgent } from '../../../core/studio/codex-agent';
import { CodexStatus } from '../../../local/checks';
import { Launcher } from '../../../local/launcher';
import { localStudio } from '../../../local/seams';
import { TeacherSettings } from '../../../local/settings';
import { execute, fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
const library = join(root, 'library');
for (const [name, title, section] of [
  ['quantum-v1', 'Introductory Quantum Mechanics', 'Superposition'],
  ['linear-algebra', 'Linear Algebra', 'Eigenvectors'],
]) {
  await execute(join(library, name), { op: 'course.init', title });
  await execute(join(library, name), { op: 'curriculum.save', concepts: [{ id: 'first', title: section }], route: ['first'], coverage: [] });
}
await execute(join(library, 'thermo'), { op: 'course.init', title: 'Thermodynamics' });

const fakeStudio = join(import.meta.dir, '../../fake-studio.ts');

serve({
  library,
  models: fakeModel((_prompt, turn) => reply(turn, 'Lesson.')),
  settings: new TeacherSettings(join(root, 'config', 'settings.json')),
  // Not this computer's launcher or Codex: the library's card and checks have their own fixture.
  launcher: new Launcher({ path: join(root, 'none', 'throughline.desktop'), kind: 'linux' }),
  checks: new CodexStatus(async () => [], async () => null as never),
  // A Codex without Studio's methods: the library keeps its Codex-chat buttons, and no real Codex starts.
  studio: localStudio(library, new CodexAgent([process.execPath, fakeStudio, join(root, 'studio.log'), 'old']), join(root, 'config', 'studio.json')),
});
