// Studio's agent on a learner's machine: one `codex app-server --stdio` process (the second App Server client, beside
// the teaching runner in core/model/codex.ts). Messages are one JSON object per line, without a "jsonrpc" field.
import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { spawnLines, type Child } from '../platform/spawn';
import { NOT_FOUND, appServer, codexEnv } from '../model/codex';
import { AgentError, type AgentMessage, type AgentScope, type AgentSession, type StudioAgent } from './agent';

type Waiting = { resolve: (message: Record<string, any> | null) => void };

class AppServerSession implements AgentSession {
  private ids = 1;
  private waiting = new Map<number, Waiting>();
  private running = true;
  /** Set when Throughline stopped it because it stopped answering. */
  restarted = false;

  constructor(
    private child: Child,
    onMessage: (message: AgentMessage) => void,
    onExit: () => void,
    /** The executable it was started from, when known as a path. */
    private executable: string | null = null,
  ) {
    (async () => {
      try {
        for await (const line of child.lines()) {
          let message: Record<string, any>;
          try {
            message = JSON.parse(line);
          } catch {
            continue;
          }
          if (!message || typeof message !== 'object') continue;
          if (!('method' in message) && this.waiting.has(message.id)) {
            this.waiting.get(message.id)!.resolve(message);
          } else if ('method' in message) {
            try {
              onMessage(message as AgentMessage);
            } catch (error) {
              // a bad notification must not stop the reader
              console.error('Studio could not handle a message from Codex', error);
            }
          }
        }
      } catch {
        // the pipe broke: the process is gone
      }
      this.running = false;
      for (const waiting of this.waiting.values()) waiting.resolve(null);
      this.waiting.clear();
      onExit();
    })();
    child.exited.then(() => (this.running = false));
  }

  alive() {
    return this.running;
  }

  /** The Codex desktop app on Windows (and its macOS bundle) replaces itself on update and deletes the old version's
   * folder. A session started from there keeps answering chat, but every command fails to start its helpers (#270), so
   * Studio starts a fresh one, from wherever Codex is now, as soon as the old executable is gone. */
  current() {
    return !this.executable || existsSync(this.executable);
  }

  private send(message: unknown) {
    this.child.writeLine(JSON.stringify(message));
  }

  call(method: string, params: Record<string, unknown>, timeoutSeconds = 30): Promise<Record<string, any>> {
    const id = this.ids++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new AgentError('studio_unanswered', `Codex did not answer ${method} in time`));
      }, timeoutSeconds * 1000);
      this.waiting.set(id, {
        resolve: (message) => {
          clearTimeout(timer);
          this.waiting.delete(id);
          if (message === null) {
            reject(
              this.restarted
                ? new AgentError('studio_restarted', 'Codex stopped answering, so Throughline restarted it')
                : new AgentError('studio_unanswered', 'Codex closed'),
            );
          } else if ('error' in message) {
            const error = message.error ?? {};
            reject(new AgentError(error.code === -32601 ? 'studio_unsupported' : 'studio_failed', String(error.message || `Codex could not ${method}`)));
          } else resolve(message.result ?? {});
        },
      });
      if (!this.running) return this.waiting.get(id)!.resolve(null);
      this.send({ id, method, params });
    });
  }

  notify(method: string, params: Record<string, unknown>) {
    this.send({ method, params });
  }

  respond(id: string | number, result: unknown) {
    this.send({ id, result });
  }

  refuse(id: string | number, message: string) {
    this.send({ id, error: { code: -32601, message } });
  }

  async close(kill = false) {
    if (kill) {
      this.restarted = true;
      this.child.kill('SIGKILL');
    }
    this.child.closeInput();
    const done = await Promise.race([this.child.exited.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]);
    if (!done) {
      this.child.kill('SIGKILL');
      await this.child.exited;
    }
  }
}

/** Codex's App Server, started on demand. `command` replaces it (tests use a scripted one). */
export class CodexAgent implements StudioAgent {
  /** `command` may be a function, read at each start, as `appServer()` finds Codex again each time. */
  constructor(private command?: string[] | (() => string[])) {}

  async start(scope: AgentScope, onMessage: (message: AgentMessage) => void, onExit: () => void): Promise<AgentSession> {
    const command = (typeof this.command === 'function' ? this.command() : this.command) ?? appServer();
    let child: Child;
    try {
      child = spawnLines(command, { cwd: scope.cwd, env: codexEnv(command[0]) ?? { ...process.env } });
    } catch {
      throw new AgentError('studio_unavailable', NOT_FOUND);
    }
    return new AppServerSession(child, onMessage, onExit, isAbsolute(command[0]) ? command[0] : null);
  }
}
