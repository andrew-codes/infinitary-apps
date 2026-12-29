import type { InvokeChannel } from "@shared/ipc";
import { resyncReads, retryFailedReads } from "./resync";

/** Only a single welcome shares answers. A later push, click or welcome must reach the owner again. */
export class ReadRound {
  private readonly requests = new Map<string, Promise<unknown>>();

  ask<T>(channel: InvokeChannel, args: readonly unknown[], read: () => Promise<T>): Promise<T> {
    const key = JSON.stringify([channel, args]);
    const held = this.requests.get(key);
    if (held) return held as Promise<T>;
    const answer = read();
    this.requests.set(key, answer);
    return answer;
  }
}

type Reader = (round: ReadRound, reload: boolean) => unknown;

/** Window-owned reads are not plugin grants. Their callbacks keep the preload's typed, restricted API. */
export class OneTimeReads {
  private readonly readers = new Set<Reader>();

  follow(read: Reader): () => void {
    const listener: Reader = (round, reload) => read(round, reload);
    this.readers.add(listener);
    return () => {
      this.readers.delete(listener);
    };
  }

  async welcome(reload: boolean): Promise<void> {
    const round = new ReadRound();
    if (reload) resyncReads(round);
    else retryFailedReads(round);
    await Promise.allSettled(
      [...this.readers].map(async (read) => {
        if (this.readers.has(read)) await read(round, reload);
      }),
    );
  }
}

export const windowReads = new OneTimeReads();
