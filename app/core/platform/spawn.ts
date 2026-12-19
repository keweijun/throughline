// Child processes. One of the four modules that may use Bun-only APIs (database, images, passwords, child processes),
// so a move to Node replaces this file only.

export interface Child {
  /** Writes one line (a newline is added). Ignores a closed pipe: the reader reports the exit. */
  writeLine(line: string): void;
  /** stdout, line by line, until the process closes it. */
  lines(): AsyncIterable<string>;
  /** The last few KB of stderr, for error messages. */
  stderrTail(): string;
  closeInput(): void;
  kill(signal?: 'SIGTERM' | 'SIGKILL'): void;
  /** Resolves with the exit code. */
  exited: Promise<number | null>;
  pid: number;
}

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
}

export function spawnLines(command: string[], options: SpawnOptions = {}): Child {
  const proc = Bun.spawn(command, {
    cwd: options.cwd,
    env: options.env as Record<string, string> | undefined,
    stdin: 'pipe',
    stdout: 'pipe',
    stderr: 'pipe',
    windowsHide: true,
  });
  let tail = '';
  (async () => {
    const decoder = new TextDecoder();
    try {
      for await (const chunk of proc.stderr as ReadableStream<Uint8Array>) {
        tail = (tail + decoder.decode(chunk, { stream: true })).slice(-4096);
      }
    } catch {
      // the process is gone
    }
  })();
  let inputClosed = false;
  return {
    pid: proc.pid,
    exited: proc.exited,
    writeLine(line) {
      if (inputClosed) return;
      try {
        proc.stdin.write(line + '\n');
        proc.stdin.flush();
      } catch {
        // Codex has exited; the reader reports it
      }
    },
    async *lines() {
      const decoder = new TextDecoder();
      let buffer = '';
      for await (const chunk of proc.stdout as ReadableStream<Uint8Array>) {
        buffer += decoder.decode(chunk, { stream: true });
        let index: number;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index);
          buffer = buffer.slice(index + 1);
          if (line.trim()) yield line;
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) yield buffer;
    },
    stderrTail: () => tail,
    closeInput() {
      if (inputClosed) return;
      inputClosed = true;
      try {
        proc.stdin.end();
      } catch {
        // already closed
      }
    },
    kill(signal = 'SIGTERM') {
      try {
        proc.kill(signal);
      } catch {
        // already gone
      }
    },
  };
}

/** Starts a program without waiting for it or keeping its output (opening a file in its app). Throws when it cannot
 * be started. */
export function spawnDetached(command: string[]): void {
  const proc = Bun.spawn(command, { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', windowsHide: true });
  proc.unref();
}
