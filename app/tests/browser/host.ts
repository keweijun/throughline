// What a browser-test fixture host is made of (the Python app's tests/*_browser_fixture.py modules, ported to
// app/tests/browser/hosts/<same name>.ts). A host builds a course in a scratch folder with the same operations the
// Python module called, then serves it with a fake model and prints its port on the first line of stdout, which
// app/tests/browser/fixture.ts reads.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute } from '../../core/ops/registry';
import '../../core/ops/modules';
import { writeGuard } from '../../local/library/moving';
import { startServer, type ServerOptions } from '../../local/serve';
import { TeacherSettings } from '../../local/settings';
import type { Studio } from '../../core/studio/studio';
import type { Doc } from '../../core/db/record';
import type { ModelAccess, ModelEvent, ModelRunner, Prompt, RunOptions } from '../../core/model/runner';

/** A scratch folder removed when the host ends. */
export function scratch(prefix = 'throughline-browser-'): string {
  const folder = mkdtempSync(join(tmpdir(), prefix));
  const remove = () => rmSync(folder, { recursive: true, force: true });
  process.on('exit', remove);
  return folder;
}

/** One course operation, as `throughline.api.execute(root, request)` in the Python fixtures (`await` it). */
export async function execute_(workspace: string, request: Doc): Promise<Doc> {
  return (await execute(workspace, request, { guard: writeGuard })) as Doc;
}
export { execute_ as execute };

/** What a fake teacher is given besides the prompt: `emit` as Python's `emit`, `cancel` as its threading.Event. */
export interface FakeTurn {
  emit(event: ModelEvent): void;
  cancel: { wait(seconds: number): Promise<boolean>; isSet(): boolean };
  cwd: string;
  images: string[];
}

/** A fake model from one function of (prompt text, turn), as the Python fixtures' `Runner.run`. It may return before
 * the turn completes (a turn left running until the learner stops it waits on `cancel.wait`). */
export function fakeModel(run: (prompt: string, turn: FakeTurn) => void | Promise<void>): ModelAccess {
  const runner: ModelRunner = {
    async run(prompt: Prompt, options: RunOptions) {
      const signal = options.signal;
      const cancel = {
        isSet: () => signal.aborted,
        wait: (seconds: number) =>
          new Promise<boolean>((done) => {
            if (signal.aborted) return done(true);
            const timer = setTimeout(() => done(false), seconds * 1000);
            signal.addEventListener('abort', () => {
              clearTimeout(timer);
              done(true);
            });
          }),
      };
      await run(prompt.text(), { emit: options.emit, cancel, cwd: options.cwd, images: options.images ?? [] });
    },
  };
  return { runner: () => runner };
}

/** Emits a whole reply as Python fixtures do: final, then complete. */
export function reply(turn: FakeTurn, text: string, delta = false): void {
  if (delta) turn.emit({ kind: 'delta', text });
  turn.emit({ kind: 'final', text });
  turn.emit({ kind: 'complete' });
}

export function sleep(seconds: number): Promise<void> {
  return new Promise((done) => setTimeout(done, seconds * 1000));
}

/** Serves course folders (or a library) and prints the port, as `serve(..., on_ready=print)` did. `settings` is the
 * teacher settings file (`settings=TeacherSettings(...)`), `studio` a Studio (`studio_command=...`, see localStudio);
 * any other ServerOptions (checks, launcher, host, openPath, modelList) pass through. */
export function serve(options: Omit<ServerOptions, 'folders' | 'port' | 'settings' | 'studio'> & { folders?: string[]; settings?: string; studio?: Studio }): void {
  const started = startServer({
    ...options,
    folders: options.folders ?? [],
    settings: options.settings ? new TeacherSettings(options.settings) : undefined,
    studio: options.studio ?? null,
    port: Number(process.argv[2] ?? 0),
  });
  process.stdout.write(`${started.port}\n`);
  const stop = async () => {
    await started.stop();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
