// A library with one course, a launcher in a scratch folder and a Codex that cannot answer until checked again.
// Port of tests/launcher_browser_fixture.py.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CodexAgent } from '../../../core/studio/codex-agent';
import { CodexStatus, result } from '../../../local/checks';
import { Launcher } from '../../../local/launcher';
import { localStudio } from '../../../local/seams';
import { TeacherSettings } from '../../../local/settings';
import { execute, fakeModel, reply, scratch, serve, sleep } from '../host';

const root = scratch();
const library = join(root, 'library');
await execute(join(library, 'quantum'), { op: 'course.init', title: 'Quantum' });
await execute(join(library, 'quantum'), { op: 'curriculum.save', concepts: [{ id: 'first', title: 'Superposition' }], route: ['first'], coverage: [] });

const entry = join(root, 'applications', 'throughline.desktop');
mkdirSync(join(root, 'applications'), { recursive: true });
writeFileSync(entry, '[Desktop Entry]\nName=Throughline\n', 'utf8');

let probed = 0;
async function probe() {
  probed++;
  await sleep(0.3);
  const error = probed > 1 ? '' : 'Codex rejected initialization or generation: 401 Unauthorized';
  return result('answers', !error, error, { model: 'gpt-6-luna', seconds: 0.3 });
}

const fakeStudio = join(import.meta.dir, '../../fake-studio.ts');

serve({
  library,
  models: fakeModel((_prompt, turn) => reply(turn, 'Lesson.')),
  settings: new TeacherSettings(join(root, 'config', 'settings.json')),
  launcher: new Launcher({ path: entry, kind: 'linux', desktop: join(root, 'Desktop'), start: () => {}, output: () => null }),
  checks: new CodexStatus(async () => [result('codex', true, 'codex-cli 1.0 (/bin/codex)')], probe),
  studio: localStudio(library, new CodexAgent([process.execPath, fakeStudio, join(root, 'studio.log'), 'old']), join(root, 'config', 'studio.json')),
});
