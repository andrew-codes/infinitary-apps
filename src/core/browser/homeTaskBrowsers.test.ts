import { join } from "node:path";
import { type DeviceKind, type DeviceView, deviceKindSchema } from "@shared/devices";
import { PROTOCOL_VERSION } from "@shared/ipc";
import { type EffectivePolicy, NO_POLICY } from "@shared/managedPolicy";
import { canOpenAgain, type SavedSignIn } from "@shared/taskBrowser";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { harness } from "../../../tests/helpers/taskBrowserStandIn";
import type { WorkDeviceContact } from "../connection/connectionTypes";
import type { TaskRecord } from "../storage/taskRecordTypes";
import type { TaskChange } from "../tasks/taskWriter";
import { createHomeBrowserStores, openTaskChannel } from "./homeTaskBrowsers";
import { type KeptPages, keptPagesIn } from "./keptPages";
import { TASK_BROWSER_IDLE_MS } from "./taskBrowsers";

/**
 * A task's close reaches its browser through the task channel's watch of the
 * task board (docs/task-browser.md: Open again is "refused ... once the task
 * has closed"). Intent: INF-3307's audit row 12, a browser stopped before its
 * task closes could still be opened again after the close.
 */
async function wired(options: Parameters<typeof harness>[0] = {}) {
  const h = harness(options);
  const status = new Map<string, TaskRecord["status"]>();
  /** The computer that runs work each task moved to; absent while it runs here. */
  const placed = new Map<string, string>();
  let listener: ((change: TaskChange) => void) | undefined;
  await openTaskChannel({
    // No task command process: the browsers alone hear the close.
    host: { app: { version: "0" } as never },
    paths: { taskChannelDir: "" },
    axiBinDir: "",
    tasks: {
      get: (id) =>
        status.has(id)
          ? ({ id, status: status.get(id), deviceId: placed.get(id) ?? null } as TaskRecord)
          : undefined,
      onChange: (next) => {
        listener = next;
        return () => undefined;
      },
    },
    jobs: { answering: () => undefined },
    browsers: h.browsers,
  });
  const change = (id: string) =>
    listener?.({ seq: 1, taskIds: [id], events: [], removed: [], reset: false });
  const close = (id: string, to: "done" | "dropped") => {
    status.set(id, to);
    change(id);
  };
  const move = (id: string, to: string | undefined) => {
    if (to) placed.set(id, to);
    else placed.delete(id);
    change(id);
  };
  return { ...h, status, change, close, move };
}

describe("a closed task's browser", () => {
  it("stopped by the captain before the close cannot be opened again", async () => {
    const { browsers, status, close } = await wired();
    status.set("t1", "active");
    await browsers.forTask("t1").navigate({ url: "http://localhost:5173/" });
    browsers.stopByCaptain("t1");
    close("t1", "done");
    const fact = browsers.fact("t1");
    expect(fact).toMatchObject({ state: "stopped", stopped: "task-closed" });
    expect(fact && canOpenAgain(fact)).toBe(false);
    expect(await browsers.reopen("t1")).toMatchObject({ ok: false });
    expect(browsers.isOpen("t1")).toBe(false);
  });

  it("stopped for quiet before a drop cannot be opened again", async () => {
    const { browsers, status, close, fire } = await wired();
    status.set("t2", "active");
    await browsers.forTask("t2").navigate({ url: "http://localhost:5173/" });
    fire(TASK_BROWSER_IDLE_MS);
    expect(browsers.fact("t2")).toMatchObject({ state: "stopped", stopped: "idle" });
    close("t2", "dropped");
    expect(browsers.fact("t2")).toMatchObject({ state: "stopped", stopped: "task-closed" });
    expect(await browsers.reopen("t2")).toMatchObject({ ok: false });
    expect(browsers.isOpen("t2")).toBe(false);
  });

  it("still open at the close stops and cannot be opened again", async () => {
    const { browsers, status, close } = await wired();
    status.set("t3", "active");
    await browsers.forTask("t3").navigate({ url: "http://localhost:5173/" });
    close("t3", "done");
    expect(browsers.fact("t3")).toMatchObject({ state: "stopped", stopped: "task-closed" });
    expect(await browsers.reopen("t3")).toMatchObject({ ok: false });
  });
});

// INF-16759: the first presentation pass after a start names every live task
// in one turn, and the task channel read each one's kept page there, which
// held the start's busiest turn on a record the captain's size
// (tests/e2e/main-thread-freeze.spec.ts). Only a close reaches a browser.
describe("an open task's change after a restart", () => {
  it("reads no kept page, which the task's own browser read still finds", async () => {
    const folders = scratchDir("infinitary-task-folders-");
    const kept = keptPagesIn((taskId) => join(folders, taskId));
    const reads: string[] = [];
    const keptPages: KeptPages = {
      ...kept,
      read: (taskId) => {
        reads.push(taskId);
        return kept.read(taskId);
      },
    };
    const before = harness({ keptPages: kept, session: "run-1" });
    await before.browsers.forTask("t1").navigate({ url: "http://localhost:5173/" });
    before.browsers.closeAll();
    const { browsers, status, change } = await wired({ keptPages, session: "run-2" });
    status.set("t1", "active");
    change("t1");
    expect(reads).toEqual([]);
    expect(browsers.fact("t1")).toMatchObject({
      state: "stopped",
      url: "http://localhost:5173/",
      quit: true,
    });
    expect(reads).toEqual(["t1"]);
  });
});

// INF-7971: a crewmate the four-browser limit refused has no browser yet, so
// only its wait tells the task channel's watch that its close must reach it.
describe("a closed task the browser limit refused", () => {
  it("is forgotten at its close, so a later stop wakes nobody", async () => {
    const { browsers, status, close, slotFree } = await wired();
    for (const task of ["t1", "t2", "t3", "t4", "t5"]) {
      status.set(task, "active");
      await browsers.forTask(task).navigate({ url: "http://localhost:5173/" });
    }
    expect(browsers.waits("t5")).toBe(true);
    close("t5", "dropped");
    expect(browsers.waits("t5")).toBe(false);
    browsers.stopByCaptain("t1");
    expect(slotFree).toEqual([]);
  });

  it("is forgotten when its task moves to another computer, and not woken after it moves back", async () => {
    const { browsers, status, move, slotFree } = await wired();
    for (const task of ["t1", "t2", "t3", "t4", "t5"]) {
      status.set(task, "active");
      await browsers.forTask(task).navigate({ url: "http://localhost:5173/" });
    }
    expect(browsers.waits("t5")).toBe(true);
    move("t5", "work");
    move("t5", undefined);
    expect(browsers.waits("t5")).toBe(false);
    browsers.stopByCaptain("t1");
    expect(slotFree).toEqual([]);
  });
});

/**
 * The computers that run work, as the home picks them for Settings' signed-in
 * sites and its browser policy order (docs/task-browser.md, "Signed-in sites";
 * docs/managed-policy.md, "The crew's browser"). Intent: INF-15603, a
 * computer that also controls the first mate (kind `mac`) runs work too, yet
 * its sites never showed in Settings, so Remove, the rule and Remove all could
 * not reach them. Each case is one device kind; every kind is covered.
 */
const RUNS_WORK: Record<DeviceKind, boolean> = { mac: true, work: true, view: false };

/** A paired computer of each kind, each keeping one site of its own. */
const PAIRED: { device: DeviceView; site: SavedSignIn }[] = [
  {
    device: { id: "macbook-pro", kind: "mac", name: "MacBook Pro", pairedAt: 1_765_000_000_000 },
    site: { site: "apple.com", savedAt: 1_765_900_000_000, id: "apple-entry", automatic: true },
  },
  {
    device: { id: "windows-pc", kind: "work", name: "Windows PC", pairedAt: 1_765_100_000_000 },
    site: { site: "github.com", savedAt: 1_765_800_000_000, id: "github-entry" },
  },
  {
    device: { id: "macbook-air", kind: "view", name: "MacBook Air", pairedAt: 1_765_200_000_000 },
    site: { site: "slack.com", savedAt: 1_765_700_000_000, id: "slack-entry", automatic: true },
  },
];

function homeWith(paired: typeof PAIRED) {
  const dir = scratchDir("infinitary-home-computers-");
  const asked: [string, string, unknown][] = [];
  const contacts = new Set<(contact: WorkDeviceContact) => void>();
  let policy: EffectivePolicy = NO_POLICY;
  const stores = createHomeBrowserStores({
    host: {
      app: { packaged: false } as never,
      browser: {
        open: async () => {
          throw new Error("No page opens here.");
        },
      },
    },
    paths: {
      webSignInsDir: join(dir, "web-sign-ins"),
      privateSitesFile: join(dir, "private-sites.json"),
      crewmatesDir: join(dir, "crewmates"),
    } as never,
    tasks: {
      get: () => undefined,
      note: () => undefined,
      listActive: () => [],
      onChange: () => () => undefined,
    } as never,
    workDevices: {
      ask: async (deviceId, channel, args) => {
        asked.push([deviceId, channel, args]);
        if (channel === "inf:task-browser:sign-ins")
          return { signIns: [paired.find((one) => one.device.id === deviceId)?.site] };
        if (channel === "inf:task-browser:facts") return { facts: [] };
        return { ok: true };
      },
      onWorkDevice: (listener) => {
        contacts.add(listener);
        return () => contacts.delete(listener);
      },
      version: () => ({
        contract: PROTOCOL_VERSION,
        takesWork: true,
        changes: ["kept-sign-ins", "task-browser-policy"],
      }),
    },
    devices: { list: () => paired.map((one) => one.device) },
    cardStack: () => undefined,
    broadcastEvent: () => undefined,
    policy: () => policy,
  });
  if (!stores) throw new Error("This host keeps task browsers, so the home has its stores.");
  return {
    stores,
    asked,
    inReach: (deviceId: string) => {
      for (const listener of contacts) listener({ deviceId, contact: "in-reach" });
    },
    setPolicy: (next: EffectivePolicy) => {
      policy = next;
    },
  };
}

const settled = () => new Promise((settle) => setImmediate(settle));

describe("the computers that run work, of every kind", () => {
  it("Settings lists each one's signed-in sites and asks no computer that only controls", async () => {
    expect(deviceKindSchema.options).toEqual(Object.keys(RUNS_WORK));
    for (const kind of deviceKindSchema.options) {
      const paired = PAIRED.filter((one) => one.device.kind === kind);
      const { stores, asked } = homeWith(paired);
      const view = await stores.signInsView();
      const listed = RUNS_WORK[kind]
        ? paired.map(({ device, site }) => ({
            deviceId: device.id,
            name: device.name,
            signIns: [site],
          }))
        : undefined;
      expect(view.computers, kind).toEqual(listed);
      expect(
        asked.map(([deviceId]) => deviceId),
        kind,
      ).toEqual(RUNS_WORK[kind] ? paired.map(({ device }) => device.id) : []);
      stores.closeAll();
    }
  });

  it("each one in reach hears the home's browser policy order each time it changes", async () => {
    for (const kind of deviceKindSchema.options) {
      const paired = PAIRED.filter((one) => one.device.kind === kind);
      const { stores, asked, inReach, setPolicy } = homeWith(paired);
      for (const { device } of paired) inReach(device.id);
      await settled();
      asked.length = 0;
      setPolicy({ ...NO_POLICY, disableBrowser: true });
      stores.policyChanged();
      await settled();
      expect(asked, kind).toEqual(
        RUNS_WORK[kind]
          ? paired.map(({ device }) => [device.id, "inf:task-browser:policy", [{ disabled: true }]])
          : [],
      );
      stores.closeAll();
    }
  });
});
