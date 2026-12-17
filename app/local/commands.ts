// The commands beside the operation entry point (throughline/commands.py): setup, open, stop, courses, doctor, export,
// import. Each prints what the Python command printed.
import type { Output } from './cli';
import { pyAsciiJson } from './cli';
import { defaultRoot } from './library/paths';
import { listCourses } from './library/library';

/** `throughline courses`: every course in the library as JSON, most recently updated first. A course still in the old
 * format is listed from its old file, unchanged, with `convert: "needed"` (the Python command migrated it to list it;
 * the new app converts a course when it is first opened). */
async function courses(io: Output): Promise<number> {
  const root = defaultRoot();
  io.out(pyAsciiJson({ ok: true, result: { root, courses: await listCourses(root) } }));
  return 0;
}

export async function runCommand(argv: string[], io: Output): Promise<number> {
  switch (argv[0]) {
    case 'courses':
      return courses(io);
    default:
      io.err(`throughline ${argv[0]}: not ported yet`);
      return 2;
  }
}
