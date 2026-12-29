import type { Readable, Writable } from "node:stream";
import { CdpMessage } from "./cdpMessage";

/**
 * Google Chrome's own protocol over its private pipe (docs/task-browser.md,
 * "Google Chrome as a second engine"): Chrome started with
 * `--remote-debugging-pipe` reads commands on its fourth descriptor and
 * writes answers and events on its fifth, each message one JSON text ended
 * by a zero byte. Nothing listens on a port, so no other program on the
 * computer, a crewmate's shell among them, can reach it.
 *
 * One connection carries every page: a command for a page names its
 * session, and so does each event the page sends. An event's request and
 * WebSocket bodies come as `null` (`cdpMessage.ts`).
 */

type Message = {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  sessionId?: string;
  result?: unknown;
  error?: { message?: string; code?: number };
};

/** An event Chrome sent: its name, its fields, and the page session it came from. */
export type CdpListener = (
  method: string,
  params: Record<string, unknown>,
  sessionId: string | undefined,
) => void;

/** A command Chrome refused, or one its ended session or the closed pipe left unanswered. */
export class CdpError extends Error {
  constructor(
    readonly method: string,
    message: string,
  ) {
    super(`${method}: ${message}`);
  }
}

export class CdpPipe {
  private nextId = 0;
  private readonly waiting = new Map<
    number,
    {
      method: string;
      sessionId: string | undefined;
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
    }
  >();
  /** Each frame's or worker's session, and the session of the page or frame it is under. */
  private readonly parents = new Map<string, string>();
  private readonly listeners = new Set<CdpListener>();
  private readonly closedListeners = new Set<() => void>();
  private readonly incoming = new CdpMessage();
  private closed = false;

  constructor(
    private readonly out: Writable,
    input: Readable,
  ) {
    input.on("data", (chunk: Buffer) => this.read(chunk));
    input.on("close", () => this.close());
    input.on("error", () => this.close());
    out.on("error", () => this.close());
  }

  /** Whether Chrome's end is gone: every command now fails at once. */
  get isClosed(): boolean {
    return this.closed;
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new CdpError(method, "Chrome is gone"));
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, {
        method,
        sessionId,
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      this.out.write(
        `${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`,
      );
    });
  }

  on(listener: CdpListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onClose(listener: () => void): void {
    if (this.closed) listener();
    else this.closedListeners.add(listener);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const [, wait] of this.waiting) wait.reject(new CdpError(wait.method, "Chrome is gone"));
    this.waiting.clear();
    for (const listener of this.closedListeners) listener();
    this.closedListeners.clear();
    this.listeners.clear();
    this.parents.clear();
  }

  private read(chunk: Buffer): void {
    let start = 0;
    let end = chunk.indexOf(0, start);
    while (end !== -1) {
      this.incoming.add(chunk.subarray(start, end));
      this.deliver(this.incoming.take());
      start = end + 1;
      end = chunk.indexOf(0, start);
    }
    if (start < chunk.length) this.incoming.add(chunk.subarray(start));
  }

  private deliver(bytes: Buffer): void {
    let message: Message;
    try {
      // Decoded in here too: a message past the longest text Node can hold
      // throws, and must cost only itself, never the messages after it.
      message = JSON.parse(bytes.toString("utf8")) as Message;
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const wait = this.waiting.get(message.id);
      if (!wait) return;
      this.waiting.delete(message.id);
      if (message.error) {
        wait.reject(new CdpError(wait.method, message.error.message ?? "refused"));
      } else {
        wait.resolve(message.result ?? {});
      }
      return;
    }
    if (!message.method) return;
    const params = message.params ?? {};
    if (message.method === "Target.attachedToTarget" && message.sessionId) {
      this.parents.set(String(params.sessionId), message.sessionId);
    }
    for (const listener of [...this.listeners]) {
      listener(message.method, params, message.sessionId);
    }
    // After the listeners, so a command that fails with its page finds the page already gone.
    if (message.method === "Target.detachedFromTarget") this.ended(String(params.sessionId));
  }

  /**
   * Chrome drops a session without answering what it still held: a press
   * whose click closes its own page can lose its answer this way. So those
   * commands fail here, and so do those of every session under it.
   */
  private ended(sessionId: string): void {
    const gone = new Set([sessionId]);
    // A set's walk reaches what is added to it on the way, so this finds every depth.
    for (const each of gone) {
      for (const [child, parent] of this.parents) if (parent === each) gone.add(child);
      this.parents.delete(each);
    }
    for (const [id, wait] of this.waiting) {
      if (wait.sessionId === undefined || !gone.has(wait.sessionId)) continue;
      this.waiting.delete(id);
      wait.reject(new CdpError(wait.method, "the page or frame it was sent to is gone"));
    }
  }
}
