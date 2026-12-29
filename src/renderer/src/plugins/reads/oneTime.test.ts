import { expect, it, vi } from "vitest";
import { readBoardWithoutClosed } from "./appExecutor";
import { COALESCE_MS, ReadExecutor } from "./executor";
import { OneTimeReads } from "./oneTime";
import { onResync } from "./resync";

// docs/view.md: every active channel and argument set is asked once on each return.
it("shares one round across duplicate readers, never across welcomes or different arguments", async () => {
  for (let mask = 0; mask < 16; mask++) {
    const reads = new OneTimeReads();
    const calls: string[] = [];
    const delivered: number[] = [];
    const requests = [
      ["inf:cards:thread", "c-buoys"],
      ["inf:cards:thread", "c-buoys"],
      ["inf:cards:thread", "c-lights"],
      ["inf:tasks:detail", "c-buoys"],
    ] as const;
    for (const [index, [channel, id]] of requests.entries()) {
      const stop = reads.follow(async (round) => {
        const answer = await round.ask(channel, [id], async () => calls.push(`${channel}:${id}`));
        delivered.push(answer);
      });
      if ((mask & (1 << index)) === 0) stop();
    }
    const open = requests
      .filter((_, i) => mask & (1 << i))
      .map(([channel, id]) => `${channel}:${id}`);
    const unique = [...new Set(open)];
    for (const reload of [false, true]) {
      await reads.welcome(reload);
      expect(calls).toEqual(unique);
      expect(delivered).toEqual(open.map((key) => unique.indexOf(key) + 1));
      calls.length = 0;
      delivered.length = 0;
    }
  }
});

// docs/view.md: a reload refreshes the stage and its board subscription with the same answer.
it.each(["shared", "older home", "gap"])(
  "uses only a current, successful stage answer on reload: %s",
  async (route) => {
    vi.useFakeTimers();
    const reads = new OneTimeReads();
    const board = (seq: number) => ({ seq, at: seq, tasks: [], projects: [], links: [] });
    const catalog = vi.fn(async () => board(4)).mockResolvedValueOnce(board(1));
    let delta: ((payload: unknown) => void) | undefined;
    const executor = new ReadExecutor({
      read: catalog,
      onResync,
      onEvent: () => () => {},
      onPush: (channel, listener) => {
        if (channel === "inf:tasks:delta") delta = listener;
        return () => {};
      },
    });
    const shown: unknown[] = [];
    const failed = vi.fn();
    const stop = executor.subscribe(
      "tasks.board",
      { closed: false },
      {
        onValue: (value) => shown.push(value),
        onError: failed,
      },
    );
    try {
      await vi.advanceTimersByTimeAsync(0);
      let release!: (value: ReturnType<typeof board>) => void;
      const pending = new Promise<ReturnType<typeof board>>((resolve) => {
        release = resolve;
      });
      const stage = vi.fn(async (args?: { closed: false }) => {
        if (args && route === "older home") throw new Error("unsupported argument");
        return pending;
      });
      vi.stubGlobal("window", { infinitary: { tasks: { board: stage } } });
      reads.follow(readBoardWithoutClosed);
      const reload = reads.welcome(true);
      if (route === "gap") {
        delta?.({
          baseSeq: 3,
          seq: 4,
          at: 4,
          upserts: [],
          removed: [],
          projects: [],
          links: { added: [], removed: [] },
        });
      }
      await vi.advanceTimersByTimeAsync(COALESCE_MS);
      release(board(2));
      await reload;
      await vi.advanceTimersByTimeAsync(0);
      expect(failed).not.toHaveBeenCalled();
      expect(shown).toEqual([board(1), board(route === "gap" ? 4 : 2)]);
      expect(stage).toHaveBeenCalledTimes(route === "older home" ? 2 : 1);
      expect(catalog).toHaveBeenCalledTimes(route === "gap" ? 2 : 1);
    } finally {
      stop();
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  },
);
