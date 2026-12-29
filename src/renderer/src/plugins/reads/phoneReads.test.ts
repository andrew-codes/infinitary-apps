import { readFileSync } from "node:fs";
import type { Card } from "@shared/cards";
import type { FeedLine } from "@shared/feed";
import type { StoreValue } from "@shared/personal/contracts";
import { PANEL_READ_NAMES, type PersonalStoreRequest } from "@shared/personal/manifest";
import type { HostMessage } from "@shared/plugins/bridge";
import type { QuotaSnapshotView } from "@shared/quota";
import type { TaskBoard, TaskView } from "@shared/tasks";
import { describe, expect, it, vi } from "vitest";
import {
  type PhoneAsk,
  phonePanelStore,
  phoneReads,
} from "../../../../../ios/Infinitary/CardRuntime/phoneReads";
import { FrameController } from "../frames/frameController";

/**
 * A panel or a card on the phone reads through this folder's executor, under
 * the phone's own read api (docs/ios.md, "Panels"). Its `quota.snapshot` is
 * handed the panel contract's fields as a desktop window hands them, never
 * the account's id or the identity the provider reported.
 */
describe("the phone's quota read for a panel", () => {
  it("hands the page the panel contract's fields only", async () => {
    const reading: QuotaSnapshotView = {
      generatedAt: "2026-11-26T00:00:00.000Z",
      fetchedAt: 1_795_000_000_000,
      providers: [
        {
          provider: "codex",
          label: "Codex",
          accountId: "acct-codex-21aa",
          accountLabel: "Work",
          panelAccountLabel: "Work",
          account: "Example Org",
          status: "rate_limited",
          reason: "vendor_429",
          retryAfter: "120",
          stale: true,
          measuredAt: 1_794_990_000_000,
          savedResets: { available: 2, applicable: 1 },
          detail: "Couldn't read this allowance just now.",
          windows: [],
        },
      ],
    };
    const asked: string[] = [];
    const reads = phoneReads(async (channel) => {
      asked.push(channel);
      return reading;
    });
    const seen: unknown[] = [];
    const stop = reads.executor.subscribe(
      "quota.snapshot",
      {},
      { onValue: (value) => seen.push(value), onError: () => {} },
    );
    await expect.poll(() => seen.length).toBe(1);
    expect(asked).toEqual(["inf:quota:snapshot"]);
    expect(seen[0]).toStrictEqual({
      fetchedAt: 1_795_000_000_000,
      providers: [
        {
          provider: "codex",
          label: "Codex",
          accountLabel: "Work",
          status: "rate_limited",
          stale: true,
          measuredAt: 1_794_990_000_000,
          detail: "Couldn't read this allowance just now.",
          windows: [],
        },
      ],
    });
    stop();
  });
});

/**
 * INF-10410: a phone that comes back after a long gap often reads everything
 * again instead of hearing the pushes it missed, and a drawn panel's store
 * changes come only as pushes. The panel page's store hears that reload.
 */
describe("a panel page's store on the phone", () => {
  it("tells the panel's frame each key of its slice when the phone reads everything again", async () => {
    const rows: Record<string, StoreValue> = {
      now: { version: "0.8.16-alpha.139", readAt: 1_796_677_260_000 },
      ios: { build: "0.27", readAt: 1_796_677_260_000 },
    };
    const asked: unknown[][] = [];
    const ask = async (channel: string, args: unknown[]) => {
      asked.push([channel, ...args]);
      const request = args[0] as PersonalStoreRequest;
      if (channel !== "inf:plugins:db" || request.op !== "list") return {};
      return {
        entries: Object.entries(rows).map(([key, value]) => ({ key, value, updatedAt: 1 })),
      };
    };
    const reads = phoneReads(ask);
    const posted: HostMessage[] = [];
    const controller = new FrameController(
      {
        pluginId: "personal-rolling-alpha",
        reads: [],
        actions: [],
        onAction: async () => undefined,
        store: { extensionId: "rolling-alpha" },
      },
      "dark",
      {
        executor: reads.executor,
        fetch: async () => ({ ok: false }) as never,
        store: phonePanelStore(ask, reads),
      },
      { post: (message) => posted.push(message) },
    );
    const notices = () =>
      posted.flatMap((message) => (message.type === "store" ? [message.key] : []));
    controller.receive({ fm: 2, type: "ready" });
    reads.push("inf:plugins:db", { extensionId: "rolling-alpha", key: "now" });
    expect(notices()).toEqual(["now"]);
    posted.length = 0;

    reads.resync();
    await expect.poll(() => notices()).toEqual(["now", "ios"]);
    expect(asked).toEqual([["inf:plugins:db", { op: "list", extensionId: "rolling-alpha" }]]);
    controller.dispose();
  });
});

/**
 * The ask (INF-11605): a panel or a card is never handed a Claude account's
 * sign-in email in its feed or a task's record, while the app's own panels
 * keep it. Every frame host reads through `FrameSubscriptions`, so a page on
 * the phone asks as the desktop window does; a home without the change
 * refuses the argument and is asked again without it.
 */
describe("a frame's feed read on the phone", () => {
  const LINE: FeedLine = {
    kind: "info",
    text: "Noted: Account 1 ran out of allowance, so this task moved by itself to the Claude account Account 2; it keeps its conversation",
    at: 1_796_950_000_000,
    taskKey: "INF-12",
    event: "note",
  };

  function subscribed(pluginId: string, ask: PhoneAsk) {
    const reads = phoneReads(ask);
    const posted: HostMessage[] = [];
    const controller = new FrameController(
      { pluginId, reads: ["feed.recent"], actions: [], onAction: async () => undefined },
      "dark",
      { executor: reads.executor, fetch: async () => ({ ok: false }) as never },
      { post: (message) => posted.push(message) },
    );
    controller.receive({ fm: 2, type: "ready" });
    controller.receive({
      fm: 2,
      type: "request",
      id: 1,
      verb: "subscribe",
      sub: 1,
      read: "feed.recent",
    });
    const values = () =>
      posted.flatMap((message) =>
        message.type === "data" && "value" in message ? [message.value] : [],
      );
    return { controller, values };
  }

  it("asks the home for named lines for every frame but the app's own", async () => {
    for (const [pluginId, asks] of [
      ["personal-crew-reports", [{ panel: true }]],
      ["installed-standup", [{ panel: true }]],
      ["host", [{ panel: true }]],
      ["firstmate", []],
      ["firstmate-gated-batches", []],
    ] as const) {
      const asked: unknown[][] = [];
      const { controller, values } = subscribed(pluginId, async (channel, args) => {
        asked.push([channel, ...args]);
        return [LINE];
      });
      await expect.poll(() => values()).toEqual([[LINE]]);
      expect(asked, pluginId).toEqual([["inf:feed:recent", ...asks]]);
      controller.dispose();
    }
  });

  it("reads the lines as recorded from a home that refuses the argument", async () => {
    const asked: unknown[][] = [];
    const { controller, values } = subscribed("personal-crew-reports", async (channel, args) => {
      asked.push([channel, ...args]);
      if (args.length > 0) throw new Error("inf:feed:recent: too many arguments");
      return [LINE];
    });
    await expect.poll(() => values()).toEqual([[LINE]]);
    expect(asked).toEqual([["inf:feed:recent", { panel: true }], ["inf:feed:recent"]]);
    controller.dispose();
  });
});

/**
 * The iPhone app "gets the phone hot really quickly": pages of panels nobody
 * sees no longer hear the computer's updates, and read again once they show
 * (docs/ios.md, "Panels"). Such a page is owed every value that changed
 * meanwhile, the cards a task is drawn against included, which no read of
 * the board brings.
 */
describe("a panel page that shows again after updates it never heard", () => {
  const harbour: TaskView = {
    id: "harbour",
    key: "TID-4",
    projectId: "scratch",
    parentId: null,
    kind: "work",
    title: "Read the harbour gauge",
    goal: null,
    priority: 2,
    status: "active",
    activity: "idle",
    closedReason: null,
    startPolicy: "when-ready",
    flags: { blocked: false, held: false, needsYou: false, ready: false },
    blockedBy: [],
    blocks: [],
    children: { total: 0, closed: 0 },
    assignee: null,
    model: null,
    tier: null,
    repo: null,
    delivery: null,
    outcomeSummary: null,
    waitingCardId: null,
    createdAt: 1_798_000_000_000,
    updatedAt: 1_798_000_000_000,
    startedAt: 1_798_000_000_000,
    closedAt: null,
  };
  const gauge: Card = {
    id: "gauge-card",
    taskId: "harbour",
    author: "crewmate",
    priority: 30,
    title: "Which gauge should the reading come from",
    meta: "Read the harbour gauge",
    body: "<p>The north gauge reads 4 cm higher.</p>",
    actions: [
      { id: "north", label: "North gauge" },
      { id: "south", label: "South gauge" },
    ],
    status: "ready",
    minimized: true,
    createdAt: 1_798_000_100_000,
  };

  // In milliseconds after the page is told to read again: the cards move once more, or not at all.
  const cardsMove = [null, 20, 60, 100, 140, 180, 220, 260];
  it.each(cardsMove)("draws every value that changed, the cards moving at %s", async (at) => {
    vi.useFakeTimers();
    let board: TaskBoard = {
      seq: 7,
      at: 1_798_000_000_000,
      tasks: [harbour],
      projects: [],
      links: [],
    };
    let cards: Card[] = [];
    let feed: FeedLine[] = [];
    let music = false;
    // In milliseconds: the cards arrive while the board's own answer is still on its way.
    const answers: Record<string, [number, () => unknown]> = {
      "inf:cards:list": [80, () => cards],
      "inf:tasks:board": [120, () => board],
      "inf:feed:recent": [20, () => feed],
      "inf:settings:current": [20, () => ({ "ambient-music": { on: music } })],
    };
    const reads = phoneReads(async (channel) => {
      const [ms, answer] = answers[channel] ?? [0, () => undefined];
      const value = answer();
      await new Promise((done) => setTimeout(done, ms));
      return value;
    });
    const shown = new Map<string, unknown>();
    const stops = (
      [
        ["tasks.board", {}],
        ["feed.recent", {}],
        ["settings.current", { names: ["ambient-music"] }],
      ] as const
    ).map(([name, args]) =>
      reads.executor.subscribe(name, args, {
        onValue: (value) => shown.set(name, value),
        onError: () => {},
      }),
    );
    const rows = () =>
      (shown.get("tasks.board") as TaskBoard | undefined)?.tasks.map((task) => [
        task.title,
        task.minimizedCardId,
      ]);
    try {
      await vi.advanceTimersByTimeAsync(1_000);
      expect(rows()).toEqual([["Read the harbour gauge", undefined]]);

      const tide = { ...harbour, id: "tide", key: "TID-5", title: "Chart the spring tide" };
      board = { ...board, seq: 9, tasks: [harbour, tide] };
      cards = [gauge];
      feed = [{ kind: "info", text: "The gauge was read", at: 1_798_000_200_000 }];
      music = true;
      reads.resync();
      if (at !== null) {
        await vi.advanceTimersByTimeAsync(at);
        reads.push("inf:cards", cards);
      }
      await vi.advanceTimersByTimeAsync(1_000);

      expect(rows()).toEqual([
        ["Read the harbour gauge", "gauge-card"],
        ["Chart the spring tide", undefined],
      ]);
      expect(shown.get("feed.recent")).toEqual(feed);
      expect(shown.get("settings.current")).toEqual({ "ambient-music": { on: true } });
    } finally {
      vi.useRealTimers();
      for (const stop of stops) stop();
    }
  });
});

/**
 * The iPhone app "freezes the entire UI for a split second" (INF-20378): a
 * panel's page is handed only the pushes its declared reads hear, from the
 * generated list both apps hold. A push left off that list would leave the
 * panel drawing old data, and one too many is work the phone does for nothing.
 */
describe("the pushes both apps hand a panel's page for its reads", () => {
  const contracts = {
    iPhone: "ios/Infinitary/InfinitaryKit/Sources/InfinitaryKit/PhoneContract.generated.swift",
    Android: "android/kit/src/main/kotlin/com/getinfinitary/kit/PhoneContract.generated.kt",
  };
  const channelsIn = (text: string) =>
    [...text.matchAll(/"(inf:[^"]+)"/g)].flatMap((found) => found[1] ?? []).sort();
  const lines = Object.entries(contracts).map(([phone, path]) => ({
    phone,
    lines: readFileSync(path, "utf8").split("\n"),
  }));
  const channels = channelsIn(
    lines[0]?.lines.find((line) => line.includes("static let pagePushes")) ?? "",
  );
  const args: Record<string, unknown> = {
    "tasks.detail": { id: "harbour" },
    "tasks.search": { query: "gauge" },
    "knowledge.entry": { id: "c-harb0r" },
    "knowledge.graph": { scope: "personal" },
    "knowledge.concepts": { scope: "personal" },
    "knowledge.directions": { scope: "personal" },
    "knowledge.findings": { scope: "personal" },
    "knowledge.direction": { id: "d-1" },
    "settings.current": { names: ["ambient-music"] },
    sql: { sql: "select 1" },
  };
  const board = { seq: 1, at: 1, tasks: [], projects: [], links: [] };
  const answers: Record<string, unknown> = {
    "inf:tasks:board": board,
    "inf:cards:list": [],
    "inf:projects:list": [],
    "inf:feed:recent": [],
    "inf:tasks:detail": { task: null, children: [], events: [], cards: [{ id: "gauge-card" }] },
    "inf:computers:resources": { computers: [] },
  };

  /** Whether a page holding the read's value does anything with a push on the channel. */
  async function hears(name: string, channel: string): Promise<boolean> {
    let used = 0;
    const reads = phoneReads(async (asked) => {
      used += 1;
      return answers[asked] ?? {};
    });
    const stop = reads.executor.subscribe(name, args[name] ?? {}, {
      onValue: () => {
        used += 1;
      },
      onError: () => {},
    });
    await vi.advanceTimersByTimeAsync(200);
    used = 0;
    const payload = new Proxy<unknown[]>([], {
      get: (target, key) => {
        used += 1;
        return Reflect.get(target, key);
      },
    });
    // A read that looks into the payload finds no real change there and may refuse it, which is hearing it too.
    try {
      reads.push(channel, payload);
    } catch {}
    await vi.advanceTimersByTimeAsync(200);
    stop();
    return used > 0;
  }

  it.each([...PANEL_READ_NAMES, "sql"])("are all that %s hears, and no more", async (name) => {
    vi.useFakeTimers();
    try {
      const heard: string[] = [];
      for (const channel of channels) if (await hears(name, channel)) heard.push(channel);
      for (const { phone, lines: contract } of lines) {
        const from = contract.findIndex((line) => line.includes("readPushes"));
        const row = contract.slice(from).find((line) => line.trim().startsWith(`"${name}"`));
        expect(channelsIn(row ?? ""), phone).toEqual(heard);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
