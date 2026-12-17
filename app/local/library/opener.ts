// Opens a file or folder on this computer, in its own app or the file manager (throughline/files.py `Opener`).

import { existsSync, statSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import { OperationError } from '../../core/course/records';
import { spawnDetached } from '../../core/platform/spawn';

const DOCUMENTS = new Set([
  '.pdf', '.md', '.markdown', '.txt', '.text', '.json', '.yaml', '.yml', '.toml', '.csv', '.tsv', '.tex', '.bib',
  '.doc', '.docx', '.odt', '.rtf', '.ppt', '.pptx', '.odp', '.key', '.xls', '.xlsx', '.ods', '.epub',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.svg', '.heic',
]);

/** The command that opens `path`: a document in its app, a folder in the file manager, another file shown in it. */
export function openCommand(path: string, platform: string = process.platform): { command: string[]; document: boolean } {
  const isFile = statSync(path).isFile();
  const document = isFile && DOCUMENTS.has(extname(path).toLowerCase());
  // A macOS folder named like Notes.app or Setup.pkg is a bundle, which `open` would launch.
  const bundle = platform === 'darwin' && !isFile && !!extname(path);
  const reveal = (isFile && !document) || bundle;
  if (platform === 'win32') return { command: reveal ? ['explorer', `/select,${path}`] : ['explorer', path], document };
  if (platform === 'darwin') return { command: reveal ? ['open', '-R', path] : ['open', path], document };
  return { command: ['xdg-open', reveal ? dirname(path) : path], document }; // no portable way to select the file itself
}

export function openPath(path: string, start: (command: string[]) => void = spawnDetached) {
  let target = path;
  while (!existsSync(target)) {
    if (dirname(target) === target) throw new OperationError('missing_file', `${path} does not exist.`);
    target = dirname(target);
  }
  const { command, document } = openCommand(target);
  try {
    start(command);
  } catch (error) {
    throw new OperationError('cannot_open', `Could not open ${target} (${(error as Error).message}).`);
  }
  return { opened: target, shown: !document };
}
