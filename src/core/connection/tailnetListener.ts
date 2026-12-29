import type { Server as NetServer, Socket } from "node:net";
import type { TailnetDoor } from "../browsers/builtInTailscale";
import type { DoorCertificate } from "../browsers/tailscaleApp";

/**
 * How long until the door asks a device that refused or ended its listen
 * again. An ended helper is not started again by this: the ask then finds no
 * device, and the door listens once built-in Tailscale runs again.
 */
const RETRY_MS = 10_000;

export type TailnetListenerOptions = {
  /** The door's own https server for a certificate, with the sockets it holds. */
  serverFor: (certificate: DoorCertificate) => { server: NetServer; sockets: Set<Socket> };
  /** Asks the door to follow again. */
  again: () => void;
  onProblem: (text: string) => void;
  retryMs?: number;
};

type Open = {
  certificate: DoorCertificate;
  server: NetServer;
  sockets: Set<Socket>;
  stop: () => void;
};

/**
 * The browser door at this computer's built-in Tailscale device
 * (docs/browser-door.md, "At the built-in Tailscale device"): the device
 * passes each connection to its port 443 over a private channel on this
 * computer, and the door's own server answers it as one it accepted itself.
 */
export class TailnetListener {
  private held: Open | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The last refusal said, so one that repeats every few seconds is logged once. */
  private said: string | null = null;

  constructor(private readonly options: TailnetListenerOptions) {}

  /** The name the device passes connections for now. */
  name(): string | null {
    return this.held?.certificate.name ?? null;
  }

  /** Opens, moves or closes the listener. The door calls it one follow at a time. */
  async follow(want: TailnetDoor | null): Promise<void> {
    clearTimeout(this.timer);
    if (this.held && this.held.certificate.cert !== want?.certificate.cert) this.drop(this.held);
    if (!want || this.held) return;
    const { server, sockets } = this.options.serverFor(want.certificate);
    // i18n-exempt: the home's log line, which only a developer reads
    server.on("error", (error) => this.say(`a listener failed: ${error.message}`));
    // The server takes its sockets from the device and never listens itself; a
    // server starts its header and request time limits only as it hears this.
    server.emit("listening");
    try {
      const listen = await want.listen((socket) => server.emit("connection", socket));
      const open: Open = { certificate: want.certificate, server, sockets, stop: listen.close };
      this.held = open;
      this.said = null;
      void listen.ended.then(() => {
        // Closed by the device, not by `drop`: the door serves this name again once it can.
        if (this.held !== open) return;
        this.drop(open);
        this.retry();
      });
    } catch (error) {
      server.close();
      this.say(
        // i18n-exempt: the home's log line, which only a developer reads
        `could not listen at the built-in Tailscale device: ${(error as Error).message}`,
      );
      this.retry();
    }
  }

  private drop(open: Open): void {
    this.held = null;
    open.stop();
    open.server.close();
    for (const socket of open.sockets) socket.destroy();
  }

  private retry(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(this.options.again, this.options.retryMs ?? RETRY_MS);
    this.timer.unref?.();
  }

  private say(text: string): void {
    if (this.said === text) return;
    this.said = text;
    this.options.onProblem(text);
  }
}
