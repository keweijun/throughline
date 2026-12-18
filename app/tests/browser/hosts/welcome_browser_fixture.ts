// A fresh install: an empty library, a launcher in a scratch folder and Studio on the scripted App Server in
// app/tests/fake-studio.ts. Port of tests/welcome_browser_fixture.py.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CodexAgent } from '../../../core/studio/codex-agent';
import { CodexStatus, result } from '../../../local/checks';
import { Launcher } from '../../../local/launcher';
import { localStudio } from '../../../local/seams';
import { TeacherSettings } from '../../../local/settings';
import { fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
const library = join(root, 'library');
mkdirSync(library, { recursive: true });
const entry = join(root, 'applications', 'throughline.desktop');
mkdirSync(join(root, 'applications'), { recursive: true });
writeFileSync(entry, '[Desktop Entry]\nName=Throughline\n', 'utf8');

const fakeStudio = join(import.meta.dir, '../../fake-studio.ts');

serve({
  library,
  models: fakeModel((_prompt, turn) => reply(turn, 'Lesson.')),
  settings: new TeacherSettings(join(root, 'config', 'settings.json')),
  launcher: new Launcher({ path: entry, kind: 'linux', desktop: join(root, 'Desktop'), start: () => {}, output: () => null }),
  checks: new CodexStatus(
    async () => [result('codex', true, 'codex-cli 1.0 (/bin/codex)')],
    async () => result('answers', true, '', { model: 'gpt-6-luna', seconds: 0 }),
  ),
  studio: localStudio(library, new CodexAgent([process.execPath, fakeStudio, join(root, 'studio.log')]), join(root, 'config', 'studio.json')),
});
