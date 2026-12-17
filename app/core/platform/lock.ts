// Exclusive file locks that the operating system lets go of when their holder ends, crashed or not: the course lease
// (`.learning-host.lock`), the move lock, the per-user file locks. One of the modules that may use Bun-only APIs
// (bun:ffi); a move to Node replaces this file only.
//
// On Linux and macOS this is flock(2) on an open file, as the Python app's `try_lock` (fcntl.flock), so the two
// interoperate. On Windows the file is opened with no sharing (CreateFileW, share mode 0): a second open fails until the
// holder closes it or ends.

import { closeSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname } from 'node:path';
import { dlopen, FFIType, ptr } from 'bun:ffi';

export interface Lock {
  release(): void;
}

const LOCK_EX = 2;
const LOCK_NB = 4;
const LOCK_UN = 8;

type Libc = { symbols: { flock: (fd: number, op: number) => number } };
let libc: Libc | null = null;
function posix(): Libc {
  if (!libc) {
    const names = process.platform === 'darwin' ? ['libSystem.B.dylib', '/usr/lib/libSystem.B.dylib'] : ['libc.so.6', 'libc.so'];
    let last: unknown;
    for (const name of names) {
      try {
        libc = dlopen(name, { flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 } }) as unknown as Libc;
        break;
      } catch (error) {
        last = error;
      }
    }
    if (!libc) throw last;
  }
  return libc;
}

type Kernel = {
  symbols: {
    CreateFileW: (name: number, access: number, share: number, security: null, disposition: number, flags: number, template: null) => number | bigint;
    CloseHandle: (handle: number | bigint) => number;
  };
};
let kernel: Kernel | null = null;
function windows(): Kernel {
  kernel ??= dlopen('kernel32.dll', {
    CreateFileW: { args: [FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr], returns: FFIType.ptr },
    CloseHandle: { args: [FFIType.ptr], returns: FFIType.i32 },
  }) as unknown as Kernel;
  return kernel;
}

/** The lock on `path` (created if missing), or null while another process holds it. */
export function tryLock(path: string): Lock | null {
  mkdirSync(dirname(path), { recursive: true });
  if (process.platform === 'win32') {
    const name = Buffer.from(path + '\0', 'utf16le');
    const GENERIC_WRITE = 0x40000000;
    const OPEN_ALWAYS = 4;
    const handle = windows().symbols.CreateFileW(ptr(name), GENERIC_WRITE, 0, null, OPEN_ALWAYS, 0x80, null);
    // INVALID_HANDLE_VALUE is -1, which a pointer return shows as 0 or as the all-ones address.
    if (!handle || BigInt(handle) === 0xffffffffffffffffn || Number(handle) === -1) return null;
    let held = true;
    return {
      release() {
        if (held) windows().symbols.CloseHandle(handle);
        held = false;
      },
    };
  }
  const fd = openSync(path, 'a+');
  try {
    writeSync(fd, '');
  } catch {
    // an empty write only makes sure the file exists
  }
  if (posix().symbols.flock(fd, LOCK_EX | LOCK_NB) !== 0) {
    closeSync(fd);
    return null;
  }
  let held = true;
  return {
    release() {
      if (!held) return;
      held = false;
      posix().symbols.flock(fd, LOCK_UN);
      closeSync(fd);
    },
  };
}

/** Waits for the lock on `path`, for up to `timeoutMs`; throws when it stays held. */
export function lock(path: string, timeoutMs = 10000): Lock {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const held = tryLock(path);
    if (held) return held;
    if (Date.now() > end) throw new Error(`${path} stayed locked for ${timeoutMs / 1000} s`);
    Bun.sleepSync(10);
  }
}
