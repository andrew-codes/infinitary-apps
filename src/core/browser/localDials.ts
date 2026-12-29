import { randomBytes } from "node:crypto";
import { connect, type Socket } from "node:net";
import type { HostChildProcess, HostChildSpawner } from "../host";

/**
 * A connection guard's way to this computer's own servers
 * (docs/task-browser.md, "Where a page may go"): each connection is held by
 * a helper process (./localDialProcess.ts), never by the app's own. A stop
 * of every process on a dev server's port, as `lsof -ti :PORT` lists them,
 * finds both ends of each connection there, so an app that dialed the
 * server itself was stopped with it (outside request #881).
 *
 * The guard never moves: its address, sign-in and every check stay in the
 * app, so a page has no moment without them while a helper is gone. The
 * next dial starts another.
 */

export type LocalDialParentMessage = { type: "start"; secret: string };
export type LocalDialChildMessage = { type: "listening"; port: number };

type Helper = { port: number; secret: string };

/** What one ask of a helper came to: `gone` when the helper itself never answered. */
type Answer = { socket: Socket } | "refused" | "gone";

export class LocalDials {
  private helper: Promise<Helper | undefined> | undefined;
  private child: HostChildProcess | undefined;
  private closed = false;

  constructor(
    private readonly spawner: HostChildSpawner,
    /** How long a helper may take to start, and a server to answer. */
    private readonly waitMs: number,
  ) {}

  /** A connection to the server, or nothing when it does not answer. */
  async dial(address: string, port: number): Promise<Socket | undefined> {
    // A helper stopped a moment ago may not have been heard to end yet, so
    // one that never answered is replaced once before the dial fails.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (this.closed) return undefined;
      this.helper ??= this.start();
      const starting = this.helper;
      const helper = await starting;
      const answer = helper ? await this.ask(helper, address, port) : "gone";
      if (answer !== "gone") return answer === "refused" ? undefined : answer.socket;
      if (this.helper === starting) this.drop();
    }
    return undefined;
  }

  close(): void {
    this.closed = true;
    this.drop();
  }

  private drop(): void {
    this.helper = undefined;
    this.child?.kill();
    this.child = undefined;
  }

  private start(): Promise<Helper | undefined> {
    const secret = randomBytes(32).toString("base64url");
    const child = this.spawner.spawn();
    this.child = child;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(undefined), this.waitMs);
      timer.unref?.();
      child.onMessage((raw) => {
        clearTimeout(timer);
        resolve({ port: (raw as LocalDialChildMessage).port, secret });
      });
      child.onExit(() => {
        clearTimeout(timer);
        resolve(undefined);
        if (this.child !== child) return;
        this.child = undefined;
        this.helper = undefined;
      });
      const message: LocalDialParentMessage = { type: "start", secret };
      child.postMessage(message);
    });
  }

  private ask(helper: Helper, address: string, port: number): Promise<Answer> {
    return new Promise((resolve) => {
      const socket = connect({ host: "127.0.0.1", port: helper.port, noDelay: true });
      const settle = (answer: Answer): void => {
        clearTimeout(timer);
        socket.off("readable", read);
        socket.off("close", gone);
        if (typeof answer === "string") socket.destroy();
        resolve(answer);
      };
      const gone = (): void => settle("gone");
      const read = (): void => {
        const answer = socket.read(1) as Buffer | null;
        if (answer) settle(answer[0] === 1 ? { socket } : "refused");
      };
      const timer = setTimeout(() => settle("refused"), this.waitMs);
      timer.unref?.();
      // Heard for the socket's whole life: a helper ended mid-connection
      // resets it, and `close`, which every holder hears, follows.
      socket.on("error", () => {});
      socket.once("close", gone);
      socket.on("readable", read);
      socket.write(`${helper.secret} ${port} ${address}\n`);
    });
  }
}
