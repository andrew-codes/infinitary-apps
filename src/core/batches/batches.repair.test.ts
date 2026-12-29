import type { BatchChange } from "@shared/batches";
import { describe, expect, it } from "vitest";
import { failed, passed, REPO, setup } from "../../../tests/helpers/batchesHarness";
import { BATCH_WORDS } from "./batches";

// Intent: the captain's ask that the Batches panel show a held batch's actual state
// without implying the captain must answer it: the task the first mate starts to repair
// the hold is recorded, and only while a batch is held. The project and its host are
// `batchesHarness.ts`.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "fm/task-parser",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "fm/task-export",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const LEGEND: BatchChange = {
  taskId: "t-legend",
  branch: "fm/task-legend",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): keep the legend inside the chart",
  body: "- The legend stays inside the chart.",
  at: 3_000,
};

describe("a held batch's repair", () => {
  it("records the task started to repair the hold, and refuses one while no batch is held", async () => {
    const home = setup();
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    expect(home.batches.markRepair(REPO, "t-repair")).toBe(BATCH_WORDS.noRepairHeld);
    expect(home.open().repair).toBeUndefined();

    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    expect(home.batches.markRepair(REPO, "t-repair")).toBeUndefined();
    expect(home.open().repair).toBe("t-repair");
    // The hold itself is unchanged: recording its repair answers nothing.
    expect(home.open().hold).toMatchObject({ reason: "checks", checks: ["unit-tests"] });
  });

  // Intent: INF-19750, a filing counts as the repair of the batch it was filed for. A pass that
  // reads that batch merged forms the next one in the same turn, while the filing still waits.
  it("does not name a repair of the batch before it as the next batch forms", async () => {
    const home = setup();
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    home.host.report([failed("unit-tests")]);
    await home.pass();
    home.approve(LEGEND);
    const shown: { branch: string; repair?: string }[] = [];
    home.repos.onBatch(({ batch }) => {
      const open = batch?.open;
      if (open)
        shown.push({ branch: open.branch, ...(open.repair ? { repair: open.repair } : {}) });
    });
    const held = home.open().branch;
    await home.duringPass(() => {
      expect(home.batches.markRepair(REPO, "t-repair")).toBeUndefined();
      home.host.land(31, "rebase");
    });

    const next = home.open().branch;
    expect(home.members()).toEqual([LEGEND.taskId]);
    expect(shown).toContainEqual({ branch: held, repair: "t-repair" });
    expect(shown).toContainEqual({ branch: next });
    expect(shown).not.toContainEqual({ branch: next, repair: "t-repair" });
  });
});
