import type { FmEvent } from "@shared/events";

/** How many told events are remembered, past the most a guard's record keeps. */
const REMEMBERED = 100;

/**
 * The home's Activity line for a computer's wake or restart. An answer lost
 * on the way makes the computer say it again, so each is written once.
 */
export class SilencesHeard {
  private readonly heard = new Set<string>();

  constructor(
    private readonly options: {
      nameOf: (deviceId: string) => string | undefined;
      broadcastEvent: (event: FmEvent) => void;
    },
  ) {}

  from(
    deviceId: string,
    event: { id: string; outcome: "woken" | "restarted"; silentMs: number },
  ): void {
    const name = this.options.nameOf(deviceId);
    if (name === undefined || this.heard.has(event.id)) return;
    this.heard.add(event.id);
    if (this.heard.size > REMEMBERED) this.heard.delete(this.heard.values().next().value as string);
    const { outcome, silentMs } = event;
    this.options.broadcastEvent({ type: "server_silent", outcome, silentMs, deviceId, name });
  }
}
