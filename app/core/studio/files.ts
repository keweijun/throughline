// Files Codex links to in a Studio reply, opened as Codex's own app opens them (throughline/files.py). A link to one of
// the open course's sources opens in the reader, at the linked line; any other file opens on the learner's computer.
// Only documents open in their own app: anything that might run as a program (a script, an installer, a web page) is
// shown in the file manager, as is a folder. A link to a file that is gone shows the nearest folder that still exists.

import { existsSync, statSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import type { Course } from '../course/course';
import { normcase } from '../ops/sources';
import { spawnDetached } from '../platform/spawn';
import { StudioError } from './studio';

// Files that open in a viewer or editor and run nothing on any platform's default app.
const DOCUMENTS = new Set([
  '.pdf', '.md', '.markdown', '.txt', '.text', '.json', '.yaml', '.yml', '.toml', '.csv', '.tsv', '.tex', '.bib',
  '.doc', '.docx', '.odt', '.rtf', '.ppt', '.pptx', '.odp', '.key', '.xls', '.xlsx', '.ods', '.epub',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.svg', '.heic',
]);

/** Where a course source opens for a link to it, or to the document it was converted from; null for other files. */
export function sourceLocation(course: Course, path: string, line: number | null): { source_id: string; revision: string; unit_id: string } | null {
  const key = normcase(path);
  const sources = course.read((r) =>
    r.db.all<{ id: string; path: string; revision: string | null; converted_from: string | null }>('SELECT id, path, revision, converted_from FROM sources ORDER BY id'),
  );
  for (const source of sources) {
    const original = source.converted_from ? (JSON.parse(source.converted_from) as { path?: string }).path : undefined;
    const names = [source.path, ...(original ? [original] : [])];
    if (!source.revision || !names.some((n) => normcase(n) === key)) continue;
    const pdf = source.path.toLowerCase().endsWith('.pdf');
    // A line only means a line of the text itself, not of the document a PDF was made from.
    const unit = pdf ? 'page-1' : line && line > 0 && key === normcase(source.path) ? `line-${line}` : 'line-1';
    return { source_id: source.id, revision: source.revision, unit_id: unit };
  }
  return null;
}

const platform = () => (process.platform === 'win32' ? 'nt' : process.platform);

/** The command that opens `path` in its own app or shows it in the file manager. */
export function openCommand(path: string, document: boolean, system = platform()): string[] {
  const isDir = statSync(path).isDirectory();
  // A macOS folder named like Notes.app or Setup.pkg is a bundle, which `open` would launch.
  const bundle = system === 'darwin' && isDir && !!extname(path);
  const reveal = (!isDir && !document) || bundle;
  if (system === 'nt') return reveal ? ['explorer', `/select,${path}`] : ['explorer', path];
  if (system === 'darwin') return reveal ? ['open', '-R', path] : ['open', path];
  return ['xdg-open', reveal ? dirname(path) : path]; // no portable way to select the file itself
}

/** Opens a file or folder on this computer, in its own app or the file manager. */
export function openLink(path: string, start: (command: string[]) => void = spawnDetached): { opened: string; shown: boolean } {
  let target = path;
  while (!existsSync(target)) {
    if (dirname(target) === target) throw new StudioError('missing_file', `${path} does not exist.`);
    target = dirname(target);
  }
  const document = statSync(target).isFile() && DOCUMENTS.has(extname(target).toLowerCase());
  try {
    start(openCommand(target, document));
  } catch (error) {
    throw new StudioError('cannot_open', `Could not open ${target} (${(error as Error).message}).`);
  }
  return { opened: target, shown: !document };
}
