// Studio's model access: the part of the model seam ("how the model is reached") that Studio needs. Lessons hand the
// model a prompt and read a reply (ModelRunner); Studio is an agent working on the course folder with tools, chats the
// learner returns to, approvals and questions, so it needs a different shape: an agent harness.
//
// The core's Studio (studio.ts) speaks to a StudioAgent, never to Codex directly. Locally the agent is Codex's App
// Server (codex-agent.ts). A host with many accounts can supply its own: Codex in a sandbox per account, another
// harness that speaks the same thread/turn/item protocol, or a remote agent. Studio's routes, chats, access and
// hand-offs then work unchanged.
//
// The protocol is Codex's App Server's (`codex app-server generate-ts`): Studio's page draws its threads, turns and
// items as Codex sends them, and an agent that is not Codex translates into that shape.

/** A message from the agent: a notification ({method, params}) or a request it waits on ({id, method, params}). */
export type AgentMessage = { id?: string | number; method: string; params: Record<string, any> };

export class AgentError extends Error {
  constructor(
    /** studio_failed (it answered with an error), studio_unsupported (it lacks the method), studio_unanswered (it did not
     * answer at all: hung or gone), studio_restarted (it was stopped because it hung), studio_unavailable. */
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** One running agent session: requests go in, notifications and the agent's own requests come out. */
export interface AgentSession {
  /** Sends a request and resolves with its result, or rejects with an AgentError. */
  call(method: string, params: Record<string, unknown>, timeoutSeconds?: number): Promise<Record<string, any>>;
  notify(method: string, params: Record<string, unknown>): void;
  /** Answers a request the agent sent (an approval, a question). */
  respond(id: string | number, result: unknown): void;
  /** Refuses a request the agent sent. */
  refuse(id: string | number, message: string): void;
  alive(): boolean;
  /** False once what the session runs from is gone, such as a Codex desktop app that updated itself and removed the
   * old version's folder: the process still answers, but cannot start the tools it needs. Optional; true if absent. */
  current?(): boolean;
  /** Ends the session; `kill` when it stopped answering. */
  close(kill?: boolean): Promise<void>;
}

/** Who the agent works for, and where. */
export type AgentScope = {
  /** The folder the agent starts in: the course library locally, or the course. */
  cwd: string;
};

export interface StudioAgent {
  /** Starts a session. `onMessage` receives every notification and request; `onExit` fires once when the session ends,
   * for whatever reason. */
  start(scope: AgentScope, onMessage: (message: AgentMessage) => void, onExit: () => void): Promise<AgentSession>;
}
