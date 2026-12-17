// The commands beside the operation entry point: setup, open, stop, courses, doctor, export, import.
import type { Output } from './cli';

export async function runCommand(argv: string[], io: Output): Promise<number> {
  io.err(`throughline ${argv[0]}: not ported yet`);
  return 2;
}
