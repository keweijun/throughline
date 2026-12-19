// Where the library and the per-user files are (throughline/library.py, throughline/server/settings.py).

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { OperationError } from '../../core/course/records';

/** Course folder names: lowercase letters, digits and hyphens. */
export const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** The library folder the learner set, if any. GUIDED_LEARNING_HOME is its name before 0.66, still honoured. */
export function chosenRoot(): string | null {
  const chosen = process.env.THROUGHLINE_HOME || process.env.GUIDED_LEARNING_HOME;
  return chosen ? chosen : null;
}

/** ~/Throughline: easy to find, and outside Documents, which OneDrive or iCloud often sync. */
export function defaultRoot(): string {
  return resolve(chosenRoot() ?? join(homedir(), 'Throughline'));
}

/** The library's own folder: host bookkeeping, packages waiting to be imported, archived courses and the trash. */
export function ownDir(root: string = defaultRoot()): string {
  return join(resolve(root), '.throughline');
}

export function coursePath(root: string, name: string): string {
  if (typeof name !== 'string' || !NAME.test(name))
    throw new OperationError('invalid_course_name', 'Course names use lowercase letters, digits and hyphens, for example quantum-v1');
  return join(resolve(root), name);
}
