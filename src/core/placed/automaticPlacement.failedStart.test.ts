import type { DeviceView } from "@shared/devices";
import { PLACEMENT_FACTS_SINCE, type PlacementFacts } from "@shared/placement";
import type { RepoView } from "@shared/repos";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ledger, reading, world } from "../../../tests/helpers/automaticPlacementWorld";
import type { ComputerResourceFeed } from "./computerResourceFeed";
import { memoryUsedBytes } from "./memoryUsed";
import type { WorkDevices } from "./workDevices";

// INF-16076's approved plan, part failed-start-frees-place: a start refused
// before it prepared anything no longer binds the next start to that PC.
describe("Automatic after a start that failed on the PC it chose", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date("2026-12-20T05:04:00Z") });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const notes: RepoView = { ...ledger, placementRequirements: undefined };
  const pc: DeviceView = {
    id: "desk-pc",
    kind: "mac",
    name: "Desk PC",
    pairedAt: Date.parse("2026-12-19T17:00:00Z"),
    system: "windows",
    chip: "x64",
  };

  /**
   * A Windows home without git, so the first start goes to the PC; then git
   * is installed here and the PC loses access to the project.
   */
  function pcThenHome() {
    const observation = reading(1);
    if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
    const resource = {
      status: "fresh" as const,
      observation,
      ageMs: 0,
      memoryUsedBytes: memoryUsedBytes(observation.memory),
    };
    const state: { homeGit: "available" | "unavailable"; pcAccess: "available" | "unavailable" } = {
      homeGit: "unavailable",
      pcAccess: "available",
    };
    const w = world(undefined, {
      devices: () => [pc],
      repo: () => notes,
      localFacts: async (): Promise<PlacementFacts> => ({
        system: "windows",
        chip: "x64",
        physicalComputerId: "c".repeat(64),
        tools: { git: state.homeGit },
        projectAccess: "available",
      }),
      home: () => ({ system: "windows", chip: "x64" }),
      work: {
        onWorkDevice: () => () => {},
        inReach: () => true,
        version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
        ask: async () => ({
          system: "windows",
          chip: "x64",
          physicalComputerId: "d".repeat(64),
          tools: { git: "available" },
          projectAccess: state.pcAccess,
          signIns: { providers: [], accounts: [], quota: null, served: [] },
        }),
      } as unknown as WorkDevices,
      resources: {
        onSample: () => () => {},
        readCurrent: async () => {},
        snapshot: () => ({
          computers: [
            { computerId: null, reading: resource },
            { computerId: pc.id, reading: resource },
          ],
        }),
        sampledAt: () => undefined,
      } as unknown as ComputerResourceFeed,
    });
    return { w, state };
  }

  it("chooses again when the start prepared nothing there", async () => {
    const { w, state } = pcThenHome();
    try {
      const task = w.task("index", "Index the meeting notes by date");
      expect(await w.start(task, { kind: "fix" }, notes)).toMatchObject({ computerId: pc.id });
      const placed = w.tasks.get(task.id)?.placement;
      if (!placed) throw new Error("The start saved no placement.");
      // As the start path does for a refusal before preparation: release, then Could not start.
      w.tasks.placement.releasePlacement(task.id, placed.snapshot.orderId, "ended");
      w.tasks.starts.returnStart(task.id, { kind: "failed", reason: "it was refused there" });
      expect(w.tasks.get(task.id)).toMatchObject({ placement: null, deviceId: null });

      state.homeGit = "available";
      state.pcAccess = "unavailable";
      // Past the ten seconds a computer's facts are kept, so both are read again.
      await vi.advanceTimersByTimeAsync(11_000);
      // A start reads the record as the failure left it, back on request.
      const again = w.tasks.get(task.id);
      if (!again) throw new Error("The task is gone.");
      expect(await w.start(again, { kind: "fix" }, notes)).toMatchObject({ computerId: null });
      expect(w.tasks.get(task.id)?.placement?.snapshot.computerId).toBeNull();
    } finally {
      w.dispose();
    }
  });

  it("keeps the PC and its order when the start's preparation had begun there", async () => {
    const { w, state } = pcThenHome();
    try {
      const task = w.task("index", "Index the meeting notes by date");
      expect(await w.start(task, { kind: "fix" }, notes)).toMatchObject({ computerId: pc.id });
      const orderId = w.tasks.get(task.id)?.placement?.snapshot.orderId;
      w.tasks.placement.beginPlacementPreparation(task.id);
      w.tasks.starts.returnStart(task.id, { kind: "failed", reason: "it went out of reach twice" });
      expect(w.tasks.get(task.id)).toMatchObject({ deviceId: pc.id });

      state.homeGit = "available";
      state.pcAccess = "unavailable";
      // Past the ten seconds a computer's facts are kept, so both are read again.
      await vi.advanceTimersByTimeAsync(11_000);
      // A start reads the record as the failure left it, back on request.
      const again = w.tasks.get(task.id);
      if (!again) throw new Error("The task is gone.");
      expect(await w.start(again, { kind: "fix" }, notes)).toMatchObject({ computerId: pc.id });
      expect(w.tasks.get(task.id)?.placement?.snapshot.orderId).toBe(orderId);
    } finally {
      w.dispose();
    }
  });
});
