// Detached Windows process spawning with bInheritHandles = FALSE.
//
// Bun.spawn (via libuv) calls CreateProcessW with bInheritHandles = TRUE on Windows, so when a parent
// shell such as PowerShell 5.1 leaves its own redirected stdout/stderr pipe inheritable, a detached
// `throughline host` inherits that pipe and blocks the caller (e.g. Codex or CI) forever waiting for EOF.
// Calling CreateProcessW directly with bInheritHandles = FALSE guarantees the daemon inherits zero handles.

import { dlopen, FFIType, ptr } from 'bun:ffi';

const CREATE_NEW_PROCESS_GROUP = 0x00000200;
const CREATE_NO_WINDOW = 0x08000000;
const WAIT_OBJECT_0 = 0;

/** Microsoft CRT command-line quoting (same rules as Python's subprocess.list2cmdline). */
export function quoteWinArg(arg: string): string {
  if (arg.length > 0 && !/[\s"]/.test(arg)) return arg;
  let out = '"';
  let backslashes = 0;
  for (const ch of arg) {
    if (ch === '\\') {
      backslashes++;
    } else if (ch === '"') {
      out += '\\'.repeat(backslashes * 2 + 1) + '"';
      backslashes = 0;
    } else {
      if (backslashes) {
        out += '\\'.repeat(backslashes);
        backslashes = 0;
      }
      out += ch;
    }
  }
  if (backslashes) out += '\\'.repeat(backslashes * 2);
  return out + '"';
}

function utf16z(text: string): Uint8Array {
  return new Uint8Array(Buffer.from(text + '\0', 'utf16le'));
}

type Kernel32 = ReturnType<typeof loadKernel32>;
let cachedKernel32: Kernel32 | null = null;

function loadKernel32() {
  return dlopen('kernel32.dll', {
    CreateProcessW: {
      args: [
        FFIType.ptr, // lpApplicationName
        FFIType.ptr, // lpCommandLine
        FFIType.ptr, // lpProcessAttributes
        FFIType.ptr, // lpThreadAttributes
        FFIType.i32, // bInheritHandles
        FFIType.u32, // dwCreationFlags
        FFIType.ptr, // lpEnvironment
        FFIType.ptr, // lpCurrentDirectory
        FFIType.ptr, // lpStartupInfo
        FFIType.ptr, // lpProcessInformation
      ],
      returns: FFIType.i32,
    },
    WaitForSingleObject: {
      args: [FFIType.u64, FFIType.u32],
      returns: FFIType.u32,
    },
    TerminateProcess: {
      args: [FFIType.u64, FFIType.u32],
      returns: FFIType.i32,
    },
    CloseHandle: {
      args: [FFIType.u64],
      returns: FFIType.i32,
    },
  });
}

function kernel32(): Kernel32 {
  if (!cachedKernel32) cachedKernel32 = loadKernel32();
  return cachedKernel32;
}

export interface DetachedWinChild {
  exited(): boolean;
  kill(): void;
  close(): void;
}

/** Spawns `argv` detached and windowless on 64-bit Windows with `bInheritHandles = FALSE`. */
export function spawnDetachedWindows(argv: string[], extraEnv?: Record<string, string>): DetachedWinChild {
  const k32 = kernel32();
  const appBuf = utf16z(argv[0]);
  const cmdBuf = utf16z(argv.map(quoteWinArg).join(' '));
  // STARTUPINFOW is 104 bytes on 64-bit Windows (x64 and arm64); cb = 104 at offset 0.
  const si = new Uint8Array(104);
  new DataView(si.buffer).setUint32(0, si.byteLength, true);
  // PROCESS_INFORMATION is 24 bytes on 64-bit Windows: hProcess (u64), hThread (u64), pid (u32), tid (u32).
  const pi = new Uint8Array(24);

  const savedEnv = new Map<string, string | undefined>();
  if (extraEnv) {
    for (const [key, value] of Object.entries(extraEnv)) {
      savedEnv.set(key, process.env[key]);
      process.env[key] = value;
    }
  }
  let ok = 0;
  try {
    ok = k32.symbols.CreateProcessW(
      ptr(appBuf),
      ptr(cmdBuf),
      null,
      null,
      0, // bInheritHandles = FALSE
      CREATE_NEW_PROCESS_GROUP | CREATE_NO_WINDOW,
      null, // inherit current process environment
      null,
      ptr(si),
      ptr(pi),
    );
  } finally {
    for (const [key, prev] of savedEnv) {
      if (prev === undefined) delete process.env[key];
      else process.env[key] = prev;
    }
  }
  if (!ok) {
    throw new Error(`CreateProcessW failed for ${argv[0]}`);
  }

  const view = new DataView(pi.buffer);
  const hProcess = view.getBigUint64(0, true);
  const hThread = view.getBigUint64(8, true);
  if (hThread !== 0n) k32.symbols.CloseHandle(hThread);

  let closed = false;
  return {
    exited() {
      if (closed || hProcess === 0n) return true;
      return k32.symbols.WaitForSingleObject(hProcess, 0) === WAIT_OBJECT_0;
    },
    kill() {
      if (!closed && hProcess !== 0n) k32.symbols.TerminateProcess(hProcess, 1);
    },
    close() {
      if (!closed && hProcess !== 0n) {
        closed = true;
        k32.symbols.CloseHandle(hProcess);
      }
    },
  };
}
