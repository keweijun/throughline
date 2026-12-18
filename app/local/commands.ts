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

/** Parses `--name value`, `--name=value` and switches; the rest are positional. Unknown flags are an error, as
 * argparse says. */
export function parseArgs(argv: string[], options: Record<string, 'value' | 'switch'>): { values: Record<string, string | true>; positional: string[]; error?: string } {
  const values: Record<string, string | true> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const [name, inline] = arg.includes('=') ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)] : [arg, undefined];
    const kind = options[name];
    if (!kind) return { values, positional, error: `unrecognized arguments: ${arg}` };
    if (kind === 'switch') values[name] = true;
    else {
      const value = inline ?? argv[++i];
      if (value === undefined) return { values, positional, error: `argument ${name}: expected one argument` };
      values[name] = value;
    }
  }
  return { values, positional };
}

export async function runCommand(argv: string[], io: Output): Promise<number> {
  const usage = (error: string) => {
    io.err(`usage: throughline ${argv[0]} ...\nthroughline ${argv[0]}: error: ${error}`);
    return 2;
  };
  switch (argv[0]) {
    case 'courses':
      return courses(io);
    case 'open': {
      const parsed = parseArgs(argv.slice(1), { '--port': 'value', '--no-browser': 'switch' });
      if (parsed.error || parsed.positional.length > 1) return usage(parsed.error ?? 'too many arguments');
      const port = Number(parsed.values['--port'] ?? 8765);
      if (!Number.isInteger(port)) return usage(`argument --port: invalid int value: '${parsed.values['--port']}'`);
      const { openCommand } = await import('./open');
      return openCommand({ course: parsed.positional[0], port, browser: !parsed.values['--no-browser'] }, io);
    }
    case 'setup': {
      const parsed = parseArgs(argv.slice(1), { '--no-launcher': 'switch', '--no-open': 'switch', '--language': 'value' });
      if (parsed.error || parsed.positional.length) return usage(parsed.error ?? 'unrecognized arguments');
      const language = (parsed.values['--language'] as string | undefined) ?? 'en';
      if (language !== 'en' && language !== 'zh-CN') return usage(`argument --language: invalid choice: '${language}' (choose from 'en', 'zh-CN')`);
      const { setupCommand } = await import('./setup');
      return setupCommand({ launcher: !parsed.values['--no-launcher'], open: !parsed.values['--no-open'], language }, io);
    }
    case 'doctor': {
      const { doctorCommand } = await import('./setup');
      return doctorCommand(io);
    }
    case 'stop': {
      const { stopCommand } = await import('./open');
      return stopCommand(io);
    }
    case 'host': {
      const { hostCommand } = await import('./open');
      return hostCommand(argv.slice(1), io);
    }
    case 'export': {
      const parsed = parseArgs(argv.slice(1), { '--out': 'value', '--level': 'value' });
      if (parsed.error || parsed.positional.length > 1) return usage(parsed.error ?? `unrecognized arguments: ${parsed.positional.slice(1).join(' ')}`);
      if (!parsed.positional.length) return usage('the following arguments are required: course');
      const level = (parsed.values['--level'] as string | undefined) ?? 'everything';
      if (!['route', 'lessons', 'everything'].includes(level)) return usage(`argument --level: invalid choice: '${level}' (choose from 'route', 'lessons', 'everything')`);
      const { exportCommand } = await import('./packages');
      return exportCommand({ course: parsed.positional[0], out: parsed.values['--out'] as string | undefined, level }, defaultRoot(), { out: io.out, json: pyAsciiJson });
    }
    case 'import': {
      const parsed = parseArgs(argv.slice(1), { '--name': 'value', '--fresh': 'switch', '--keep-notes': 'switch' });
      if (parsed.error || parsed.positional.length > 1) return usage(parsed.error ?? `unrecognized arguments: ${parsed.positional.slice(1).join(' ')}`);
      if (!parsed.positional.length) return usage('the following arguments are required: package');
      const { importCommand } = await import('./packages');
      const { values } = parsed;
      return importCommand({ package: parsed.positional[0], name: values['--name'] as string | undefined, fresh: !!values['--fresh'], keepNotes: !!values['--keep-notes'] }, defaultRoot(), { out: io.out, json: pyAsciiJson });
    }
    default:
      io.err(`throughline ${argv[0]}: not ported yet`);
      return 2;
  }
}
