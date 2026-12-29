import type { DeviceView } from "@shared/devices";
import { PLACEMENT_FACTS_SINCE } from "@shared/placement";
import { describe, expect, it } from "vitest";
import {
  facts,
  ledger,
  macMini,
  reading,
  world,
} from "../../../tests/helpers/automaticPlacementWorld";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { seedTask } from "../tasks/seedTask";
import type { ComputerChoiceComputer, ComputerPick } from "./computerChoice";
import type { ComputerResourceFeed } from "./computerResourceFeed";
import { memoryUsedBytes } from "./memoryUsed";
import type { WorkDevices } from "./workDevices";

/**
 * INF-16076: two parts of an approved plan waited on an earlier part's
 * approval. At the approval Automatic placed both on a MacBook Pro that runs
 * work while that earlier part's working copy was on the home, so each start
 * was refused ("whose working copy is on another computer") and sat as Could
 * not start for four hours. A computer that runs work reads the approved
 * version only from the working copy it holds there, while this computer
 * fetches it from the pushed branch (docs/task-graph.md, "A part that starts
 * at approval"), so Automatic places such a part only on the computer holding
 * that working copy or on this computer, and otherwise waits in line.
 */

/**
 * Two Macs that run work, each having said at pairing that it runs macOS,
 * so one out of reach is still a computer the decision model may wait for.
 */
const mini: DeviceView = { ...macMini, system: "macos" };
const studio: DeviceView = {
  id: "studio",
  kind: "mac",
  name: "Studio",
  pairedAt: Date.parse("2026-10-02T09:00:00Z"),
  system: "macos",
};
const COMPUTERS = [null, mini.id, studio.id] as const;
type Computer = (typeof COMPUTERS)[number];
/** Each computer's own identity, as its placement facts answer it. */
const PHYSICAL: Record<string, string> = {
  [mini.id]: "b".repeat(64),
  [studio.id]: "c".repeat(64),
};
const APPROVED = "0f3c9a1e4b7d2c6a8e5f1b3d9c7a2e4f6b8d0c1a";
const BASE_BRANCH = "inf/ledger-export-a1b2";

type Case = {
  /** The computer holding the earlier part's working copy. */
  base: Computer;
  /** Whether the earlier part merged before this start. */
  merged: boolean;
  /** The computers that run work and are in reach; this computer always is. */
  reach: ReadonlySet<string>;
  /** The computers whose processors are all busy. */
  full: ReadonlySet<Computer>;
  /** What the decision model answers, whatever computers it was offered. */
  pick: ComputerPick | undefined;
};

/**
 * This computer, the Mac mini and the Studio, each read as this Mac was
 * (`reading`), with a full computer's processors all busy as its reading
 * reports them, and a decision model asked even about one computer.
 */
function threeComputers(state: Case, offered: ComputerChoiceComputer[][]) {
  const observation = reading(1);
  if (observation.status !== "sampled") throw new Error("The captured reading is missing.");
  const fresh = (computerId: Computer) => ({
    status: "fresh" as const,
    // A sample this long decides a refusal without being read again.
    observation: {
      ...observation,
      sampleMs: 1_000,
      cpu: {
        ...observation.cpu,
        idleFraction: state.full.has(computerId) ? 0 : observation.cpu.idleFraction,
      },
    },
    ageMs: 0,
    memoryUsedBytes: memoryUsedBytes(observation.memory),
  });
  const work = {
    onWorkDevice: () => () => {},
    inReach: (id: string) => state.reach.has(id),
    version: () => ({ contract: PLACEMENT_FACTS_SINCE }),
    ask: async (id: string) => ({
      ...facts,
      physicalComputerId: PHYSICAL[id],
      signIns: { providers: [], accounts: [], quota: null, served: [] },
    }),
  } as unknown as WorkDevices;
  return world(undefined, {
    devices: () => [mini, studio],
    work,
    chooser: {
      allowed: () => true,
      alone: () => true,
      pick: async (_record, _repo, _shape, computers) => {
        offered.push(computers);
        return { pick: state.pick, depends: { notNow: false, someone: false } };
      },
    },
    resources: {
      onSample: () => () => {},
      readCurrent: async () => {},
      snapshot: () => ({
        computers: COMPUTERS.map((computerId) => ({ computerId, reading: fresh(computerId) })),
      }),
      sampledAt: () => undefined,
    } as unknown as ComputerResourceFeed,
  });
}

/**
 * Places a part that waits on an earlier part whose merge the captain
 * approved on batched pull requests, with that earlier part's working copy
 * on `state.base`: what Automatic answered and the computers it offered.
 */
async function placePart(state: Case) {
  const offered: ComputerChoiceComputer[][] = [];
  const w = threeComputers(state, offered);
  try {
    seedTask(w.tasks, {
      id: "base",
      title: "Ship the ledger export",
      status: "idle",
      outcome: "Ready to merge.",
      repoId: ledger.id,
      branch: BASE_BRANCH,
      ...(state.base ? { deviceId: state.base } : {}),
    });
    seedDelivery(w.tasks, "base", {
      mergeAuthorization: {
        version: 1,
        id: "approval-base",
        generation: 1,
        issuer: "captain",
        at: 1,
        card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
        target: {
          repoId: ledger.id,
          host: "github.com",
          owner: "o",
          name: "ledger",
          branch: BASE_BRANCH,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: APPROVED,
        proceedWithOpen: false,
        status: "standing",
        lineage: [],
      },
    });
    seedTask(w.tasks, {
      id: "part",
      title: "Add totals to the ledger export",
      status: "queued",
      repoId: ledger.id,
      blockedBy: ["base"],
      shape: { kind: "implement", delivery_ask: "queue-pr" },
    });
    if (state.merged) w.tasks.close("base", { status: "done", reason: "merged", actor: "host" });
    const part = w.tasks.get("part");
    if (!part) throw new Error("The part was not filed.");
    // The fixture must be the case it names: an approved base while unmerged, none once merged.
    expect(w.tasks.graph.approvedBase(part)?.task.id).toBe(state.merged ? undefined : "base");
    const answer = await w.placement.choose(
      part,
      ledger,
      part.title,
      part.shape ?? {
        kind: "implement",
      },
    );
    return { answer, offered };
  } finally {
    w.dispose();
  }
}

function subsets<T>(items: readonly T[]): T[][] {
  return items.reduce<T[][]>((sets, item) => [...sets, ...sets.map((set) => [...set, item])], [[]]);
}

describe("Automatic places a part that starts on an approved version", () => {
  // Bounded check of INF-16085's rule over every case of: where the earlier
  // part's working copy is (3 computers), whether it merged (2), which
  // computers that run work are in reach (4), which computers are full (8),
  // and the decision model's answer (unsure, or start or wait on each
  // computer, 7): 1,344 starts on the real placement owner and task record.
  it("starts it only where its start can read that version, and waits only when none of those can take it", async () => {
    const picks: (ComputerPick | undefined)[] = [
      undefined,
      ...COMPUTERS.flatMap((computerId) =>
        (["start", "wait"] as const).map((mode) => ({ computerId, mode })),
      ),
    ];
    let cases = 0;
    for (const base of COMPUTERS)
      for (const merged of [false, true])
        for (const reach of subsets([mini.id, studio.id]))
          for (const full of subsets(COMPUTERS))
            for (const pick of picks) {
              const state: Case = {
                base,
                merged,
                reach: new Set(reach),
                full: new Set(full),
                pick,
              };
              const named = JSON.stringify({ base, merged, reach, full, pick });
              // This computer fetches the approved version; a computer that
              // runs work reads it only from the working copy it holds.
              const canRead = (computerId: Computer) =>
                merged || computerId === null || computerId === base;
              const inReach = (computerId: Computer) =>
                computerId === null || state.reach.has(computerId);
              const { answer, offered } = await placePart(state);
              cases += 1;
              for (const computers of offered)
                for (const computer of computers)
                  expect(canRead(computer.computerId), `${named} offered`).toBe(true);
              const started = answer && "computerId" in answer ? answer.computerId : undefined;
              if (started !== undefined)
                expect(canRead(started), `${named} started on ${started}`).toBe(true);
              if (pick === undefined) {
                const room = COMPUTERS.some(
                  (computerId) =>
                    canRead(computerId) && inReach(computerId) && !state.full.has(computerId),
                );
                expect(started !== undefined, `${named} started`).toBe(room);
                if (!room) expect(answer, `${named} waits`).toMatchObject({ wait: {} });
              }
            }
    expect(cases).toBe(3 * 2 * 4 * 8 * 7);
  }, 120_000);
});
