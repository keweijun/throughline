// A library host that requires its key (`library.host_key()`), as `throughline open` starts one; the key is 64 a characters.
// Port of tests/signed_browser_fixture.py.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { CodexStatus } from '../../../local/checks';
import { SignIn } from '../../../local/host';
import { Launcher } from '../../../local/launcher';
import { TeacherSettings } from '../../../local/settings';
import { fakeModel, reply, scratch, serve } from '../host';

const root = scratch();
const library = join(root, 'library');
mkdirSync(library, { recursive: true });

serve({
  library,
  models: fakeModel((_prompt, turn) => reply(turn, 'Lesson.')),
  settings: new TeacherSettings(join(root, 'config', 'settings.json')),
  launcher: new Launcher({ path: join(root, 'none', 'throughline.desktop'), kind: 'linux' }),
  checks: new CodexStatus(async () => [], async () => null as never),
  host: { signIn: new SignIn('a'.repeat(64)), onStop: null },
});
