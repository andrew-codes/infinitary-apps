import type { StoreValue } from "@shared/personal/contracts";
import type { PersonalStoreRequest } from "@shared/personal/manifest";
import type { HostMessage } from "@shared/plugins/bridge";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { panelSettling } from "../../../../../ios/Infinitary/CardRuntime/panelSettling";
import { phonePanelStore, phoneReads } from "../../../../../ios/Infinitary/CardRuntime/phoneReads";
import { FrameController } from "../frames/frameController";

/**
 * The ask for a folded panel's text on the phone: "never let an old state
 * pass as current". A panel says its text only when the words change, so the
 * phone asks the page when it has drawn all it was handed (docs/ios.md,
 * "Panels") and takes the text for current only from that answer.
 */
describe("a panel page that says when it has drawn all it was handed", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * The page of a panel like the captain's Mac CI, which reads its store's
   * line on each change and says it in the header: the computer answers in
   * 120 ms, and the frame runs the panel's code 30 ms after each message,
   * though it answers a ping at once, as its bridge does.
   */
  function page(frame: { answers: boolean }) {
    let line: StoreValue = "3 queued";
    const settling = panelSettling(async (_channel, args) => {
      const { op } = args[0] as PersonalStoreRequest;
      const value = line;
      await new Promise((done) => setTimeout(done, 120));
      return op === "list" ? { entries: [{ key: "line", value, updatedAt: 1 }] } : { value };
    });
    const reads = phoneReads(settling.ask);
    let said: unknown = null;
    let asks = 0;
    const read = () => {
      asks += 1;
      controller.receive({
        fm: 2,
        type: "request",
        id: asks,
        verb: "store",
        op: "get",
        key: "line",
      });
    };
    const draw = (message: HostMessage) => {
      if (message.type === "store") read();
      if (message.type === "response" && message.ok)
        said = (message.result as { value: StoreValue }).value;
    };
    const controller: FrameController = new FrameController(
      {
        pluginId: "personal-mac-ci",
        reads: [],
        actions: [],
        onAction: async () => undefined,
        store: { extensionId: "mac-ci" },
      },
      "dark",
      {
        executor: reads.executor,
        fetch: async () => ({ ok: false }) as never,
        store: phonePanelStore(settling.ask, reads),
      },
      {
        post: (message) => {
          if (message.type !== "ping") setTimeout(() => draw(message), 30);
          else if (frame.answers)
            queueMicrotask(() => controller.receive({ fm: 2, type: "pong", seq: message.seq }));
        },
      },
    );
    controller.receive({ fm: 2, type: "ready" });
    read();
    return {
      reads,
      moves: (next: StoreValue) => {
        line = next;
      },
      settled: () => settling.settled(() => controller.heard()),
      said: () => said,
    };
  }

  it.each([
    [
      "an update it missed",
      (reads: ReturnType<typeof phoneReads>) =>
        reads.push("inf:plugins:db", { extensionId: "mac-ci", key: "line" }),
    ],
    ["a reload", (reads: ReturnType<typeof phoneReads>) => reads.resync()],
  ])("answers only once the panel's code has said what %s brought", async (_what, hand) => {
    const { reads, moves, settled, said } = page({ answers: true });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(said()).toBe("3 queued");

    moves("1 queued");
    hand(reads);
    const saidThen = settled().then((answered) => (answered ? said() : "no answer"));
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(saidThen).resolves.toBe("1 queued");
  });

  it("never answers for a frame that has stopped answering", async () => {
    const { settled } = page({ answers: false });
    const answered = settled();
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(answered).resolves.toBe(false);
  });

  it("answers only the newest of two asks", async () => {
    const { settled } = page({ answers: true });
    const first = settled();
    const second = settled();
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(Promise.all([first, second])).resolves.toEqual([false, true]);
  });
});
