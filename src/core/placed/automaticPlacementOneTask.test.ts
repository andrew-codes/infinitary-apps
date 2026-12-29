import type { DeviceView } from "@shared/devices";
import {
  ONE_TASK_ROOM_WAIT,
  PLACEMENT_FACTS_SINCE,
  type PlacementWait,
  placementPickedWait,
} from "@shared/placement";
import type { ResourceMemory } from "@shared/resources";
import type { WorkHours } from "@shared/workHours";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EPOCH,
  facts,
  ledger,
  MAC,
  macMini,
  opus,
  type PickChooser,
  type PlacementWorld,
  pickWorld,
  reading,
} from "../../../tests/helpers/automaticPlacementWorld";
import {
  orderPolicyOnlyRoute,
  preparePolicyOnlyRoute,
} from "../../../tests/helpers/policyOnlyRouting";
import type { RoutePreview, Router } from "../routing/router";
import { seedTask } from "../tasks/seedTask";
import type { ComputerResourceFeed } from "./computerResourceFeed";
import { memoryUsedBytes } from "./memoryUsed";
import type { WorkDevices } from "./workDevices";

/**
 * Outside issue #929: a Mac short on memory takes one task at a time while
 * macOS shows normal or warning memory pressure. The engine's own rule is
 * `placementEngine.oneTask.test.ts`; here the placement owner tells it who
 * is at work: placed tasks, tasks sent to a named computer, starts on the
 * runtime default, and another user of the same physical Mac.
 */

/** A 48 GiB MacBook Pro's real reading at warning: no memory room, two thirds of its processors idle. */
const WARNING = {
  totalBytes: 51_539_607_552,
  swapUsedBytes: 10_867_507_200,
  freeBytes: 1_129_660_416,
  purgeableBytes: 32_768,
  fileBackedBytes: 10_819_354_624,
  inactiveBytes: 8_612_773_888,
  speculativeBytes: 27_295_744,
  memoryPressure: "warning",
} satisfies ResourceMemory;
const MINI = "b".repeat(64);

function fresh(memory: ResourceMemory, idle: { logicalCpus: number; idleFraction: number }) {
  return {
    status: "fresh" as const,
    ageMs: 0,
    memoryUsedBytes: memoryUsedBytes(memory),
    observation: {
      epoch: EPOCH,
      sequence: 1,
      status: "sampled" as const,
      sampleMs: 1951.6,
      cpu: idle,
      memory,
    },
  };
}
const SHORT = fresh(WARNING, { logicalCpus: 15, idleFraction: 0.661_932_802_216_834 });
/** The same pages with the level stood in: the record holds no critical reading. */
const CRITICAL = fresh(
  { ...WARNING, memoryPressure: "critical" },
  { logicalCpus: 15, idleFraction: 0.661_932_802_216_834 },
);
const ordinary = reading(1);
if (ordinary.status !== "sampled") throw new Error("The captured reading is missing.");
const ROOMY = fresh(ordinary.memory, ordinary.cpu);

/** This Mac short on memory, beside a Mac mini that `more` may put in reach. */
function shortWorld(
  more: {
    home?: typeof SHORT;
    mini?: typeof SHORT;
    miniInReach?: boolean;
    miniIs?: string;
    miniView?: DeviceView;
    hours?: (computerId: string | null) => WorkHours | undefined;
    routed?: RoutePreview;
    chooser?: PickChooser;
  } = {},
): PlacementWorld {
  return pickWorld(more.chooser, {
    devices: () => [more.miniView ?? { ...macMini, system: "macos" }],
    work: {
      onWorkDevice: () => () => {},
      inReach: () => more.miniInReach ?? false,
      version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
      ask: async () => ({
        ...facts,
        physicalComputerId: more.miniIs ?? MINI,
        signIns: { providers: [], accounts: [], quota: null, served: [] },
      }),
    } as unknown as WorkDevices,
    resources: {
      onSample: () => () => {},
      readCurrent: async () => {},
      snapshot: () => ({
        computers: [
          { computerId: null, reading: more.home ?? SHORT },
          { computerId: macMini.id, reading: more.mini ?? SHORT },
        ],
      }),
      sampledAt: () => undefined,
    } as unknown as ComputerResourceFeed,
    ...(more.hours ? { hoursOf: more.hours } : {}),
    ...(more.routed
      ? {
          router: {
            prepare: preparePolicyOnlyRoute,
            inOrder: orderPolicyOnlyRoute,
            preview: () => more.routed,
            commit: (_taskId: string, preview: RoutePreview) => preview.result,
          } as unknown as Router,
        }
      : {}),
  });
}

/** The start's first turn begins, on the working copy its dispatch prepared. */
function beginTurn(w: PlacementWorld, id: string): void {
  w.tasks.starts.dispatch(id, {
    workspace: { repoDir: "/projects/ledger", worktreeDir: `/work/${id}`, branch: `inf/${id}` },
    accountId: null,
    assignee: "crewmate",
  });
  w.tasks.turns.setActivity(id, "running");
  w.running.add(id);
}

/** Its turn ends, as the crew's own turn end records it. */
function endTurn(w: PlacementWorld, id: string): void {
  const order = w.tasks.get(id)?.placement?.snapshot.orderId;
  if (order) w.tasks.placement.releasePlacement(id, order, "ended");
  w.tasks.turns.setActivity(id, "idle");
  w.running.delete(id);
}

const WAITS = { wait: ONE_TASK_ROOM_WAIT };

describe("AutomaticPlacement on a Mac short on memory", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-10-14T08:00:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts the next task only once the last one's turn has ended, and says why it waits", async () => {
    const w = shortWorld();
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      const totals = w.task("totals", "Fix the ledger totals");
      expect(await w.start(footer)).toMatchObject({ computerId: null });
      expect(w.tasks.get(footer.id)?.placement?.snapshot.oneTask).toBe(true);
      // Set aside, before its working copy is ready.
      expect(await w.start(totals)).toEqual(WAITS);
      beginTurn(w, footer.id);
      expect(await w.start(totals)).toEqual(WAITS);
      endTurn(w, footer.id);
      expect(await w.start(totals)).toMatchObject({ computerId: null });
    } finally {
      w.dispose();
    }
  });

  it("starts one of several tasks asked at once", async () => {
    const w = shortWorld();
    try {
      const starts = await Promise.all(
        ["one", "two", "three"].map((id) => w.start(w.task(id, `Task ${id}`))),
      );
      expect(starts.filter((start) => start && "computerId" in start)).toHaveLength(1);
      expect(starts.filter((start) => start && "wait" in start)).toEqual([WAITS, WAITS]);
    } finally {
      w.dispose();
    }
  });

  it("counts a task a person sent to this Mac", async () => {
    const w = shortWorld();
    try {
      seedTask(w.tasks, { id: "named", title: "Sent here", status: "running" });
      const footer = w.task("footer", "Fix the ledger footer");
      expect(await w.start(footer)).toEqual(WAITS);
      w.tasks.turns.setActivity("named", "idle");
      expect(await w.start(footer)).toMatchObject({ computerId: null });
    } finally {
      w.dispose();
    }
  });

  it("counts a task at work for another user of this Mac that takes no new work", async () => {
    const w = shortWorld({
      miniInReach: true,
      miniIs: MAC,
      miniView: {
        ...macMini,
        system: "macos",
        abilities: { control: { on: true }, work: { on: false } },
      },
    });
    try {
      seedTask(w.tasks, {
        id: "named",
        title: "Sent to the other user",
        deviceId: macMini.id,
        status: "running",
      });
      const footer = w.task("footer", "Fix the ledger footer");
      expect(await w.start(footer)).toEqual(WAITS);
    } finally {
      w.dispose();
    }
  });

  it.each([
    ["that takes new work", {}],
    ["whose Can take work is off", { abilities: { control: { on: true }, work: { on: false } } }],
  ])("starts beside a task at work on another physical Mac %s", async (_name, switches) => {
    const w = shortWorld({
      miniInReach: true,
      miniView: { ...macMini, system: "macos", ...switches },
    });
    try {
      seedTask(w.tasks, {
        id: "named",
        title: "Sent to the Mac mini",
        deviceId: macMini.id,
        status: "running",
      });
      expect(await w.start(w.task("footer", "Fix the ledger footer"))).toMatchObject({
        computerId: null,
      });
      expect(await w.start(w.task("totals", "Fix the ledger totals"))).toEqual(WAITS);
    } finally {
      w.dispose();
    }
  });

  it("counts a start on the runtime default until that start has run", async () => {
    const { choice: _none, ...unrouted } = opus.result;
    const w = shortWorld({ routed: { ...opus, result: unrouted } });
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      const totals = w.task("totals", "Fix the ledger totals");
      await w.start(footer);
      expect(w.tasks.get(footer.id)?.placement).toBeNull();
      expect(await w.start(totals)).toEqual(WAITS);
      w.placement.startRan(footer.id);
      expect(await w.start(totals)).not.toEqual(WAITS);
    } finally {
      w.dispose();
    }
  });

  it("starts nothing at critical", async () => {
    const w = shortWorld({ home: CRITICAL });
    try {
      const start = await w.start(w.task("footer", "Fix the ledger footer"));
      const wait = start && "wait" in start ? (start.wait as PlacementWait) : undefined;
      expect(wait).toMatchObject({ kind: "room", said: { m: "placeSpareMemoryWait" } });
    } finally {
      w.dispose();
    }
  });

  it("gives the captain's Start now a computer with room outside its hours before a short Mac inside them", async () => {
    // 03:00 to 08:00 in Los Angeles, where it is 01:00.
    const closed: WorkHours = {
      zone: "America/Los_Angeles",
      windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: 180, to: 480 }],
    };
    const w = shortWorld({
      miniInReach: true,
      mini: ROOMY,
      hours: (computerId) => (computerId === null ? undefined : closed),
    });
    try {
      const footer = w.task("footer", "Fix the ledger footer");
      expect(
        await w.placement.choose(
          footer,
          ledger,
          footer.title,
          { kind: "fix" },
          { captainStart: true },
        ),
      ).toMatchObject({ computerId: macMini.id });
    } finally {
      w.dispose();
    }
  });

  it("says one task runs at a time for a picked Mac, and names the Mac when it waits for more than that", async () => {
    const pick = async () => ({
      computerId: null,
      mode: "wait" as const,
      source: "jev/jev-1.13.0",
    });
    const w = shortWorld({
      miniInReach: true,
      mini: ROOMY,
      chooser: { allowed: () => true, pick },
    });
    const critical = shortWorld({
      miniInReach: true,
      home: CRITICAL,
      mini: ROOMY,
      chooser: { allowed: () => true, pick },
    });
    try {
      expect(await w.start(w.task("footer", "Fix the ledger footer"))).toMatchObject({
        computerId: null,
      });
      expect(await w.start(w.task("totals", "Fix the ledger totals"))).toEqual(WAITS);
      expect(await critical.start(critical.task("footer", "Fix the ledger footer"))).toEqual({
        wait: placementPickedWait(null, false, undefined),
      });
    } finally {
      w.dispose();
      critical.dispose();
    }
  });
});
