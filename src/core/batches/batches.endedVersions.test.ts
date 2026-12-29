import { type BatchChange, repairTrialOf } from "@shared/batches";
import { describe, expect, it } from "vitest";
import {
  failed,
  passed,
  REPO,
  type StandInPull,
  setup,
} from "../../../tests/helpers/batchesHarness";
import { endedBuiltOnVersions } from "./branchVersions";
import { builtOnVersions } from "./line";

// Intent: INF-17264. A change approved on a version of the open batch, whose crewmate moved it
// there with no rebuild tell, is read from that version when its repair is declared after the
// batch ended, so the record keeps an ended batch's versions (docs/delivery-rigor.md, "Repairs").
// `repairLineage.bounded.test.ts` owns the verdict they give; this file owns that each way a
// batch ends through `Batches` keeps them. The project and its host are `batchesHarness.ts`.

const PARSER: BatchChange = {
  taskId: "t-parser",
  branch: "inf/parser-dates",
  head: "5f0c2a9e41b7d3c8a6e2f9b0d4c1a7e3b8f6d2c0",
  title: "fix(parser): read dates with a time zone",
  body: "- Dates with a time zone are read as written.",
  at: 1_000,
};
const EXPORT: BatchChange = {
  taskId: "t-export",
  branch: "inf/export-csv",
  head: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
  title: "feat(export): add a CSV export",
  body: "- A report exports as CSV.",
  at: 2_000,
};
const EXPORT_AGAIN: BatchChange = {
  ...EXPORT,
  head: "e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4",
};
/** A change its crewmate moved onto the batch by itself: no batch or tell ever named it. */
const LEGEND = "t-legend";
/** The next change approved after the batch ended, whose approval saves the record again. */
const AXIS: BatchChange = {
  taskId: "t-axis",
  branch: "inf/chart-axis",
  head: "0f9e8d7c6b5a49382716f5e4d3c2b1a009182736",
  title: "fix(chart): label the axis",
  body: "- The axis names its unit.",
  at: 3_000,
};
/** The held batch's declared fix, which its early run carries before it is approved. */
const FIX: BatchChange = {
  taskId: "t-fix",
  branch: "inf/export-dates",
  head: "3c2b1a0918f7e6d5c4b3a2918070f6e5d4c3b2a1",
  title: "fix(export): read dates through the parser's new form",
  body: "- The export reads dates as the parser now writes them.",
  at: 4_000,
};
const DAY = 24 * 60 * 60 * 1000;

/** An open batch on its second version: its first carried the export's first version, which left. */
async function onItsSecondVersion() {
  const home = setup();
  home.approve(PARSER);
  home.approve(EXPORT);
  await home.pass();
  await home.pass();
  const first = home.open().head;
  await home.approve(EXPORT_AGAIN);
  await home.pass();
  const { head: second, branch } = home.open();
  expect(second).not.toBe(first);
  return { home, first, second, branch };
}
type Home = Awaited<ReturnType<typeof onItsSecondVersion>>["home"];

/** Each way a batch ends, as the app reaches it. */
const ENDINGS: Record<string, (home: Home) => Promise<void>> = {
  merged: async (home) => {
    home.host.report([passed("build")]);
    home.host.ready("clean");
    await home.pass();
    expect(home.host.pulls.get(31)).toMatchObject({ merged: true });
  },
  "was closed unmerged where the project lives": async (home) => {
    (home.host.pulls.get(31) as StandInPull).state = "closed";
    await home.pass();
  },
  "was stopped": async (home) => {
    const stop = { control: "stop", head: home.open().head } as const;
    expect(await home.batches.control(REPO, stop)).toBeUndefined();
  },
  "moved to a new branch, its merge still running": async (home) => {
    home.host.report([passed("build")]);
    home.host.ready("clean");
    home.host.noVersion = true;
    home.host.unconfirmNext = { task: "31/merge-1" };
    await home.pass();
    // The next pass reads the merge as still running, which is when Try again is offered.
    await home.pass();
    const { head, branch } = home.open();
    expect(await home.batches.answer(REPO, { action: "try-again", head })).toBeUndefined();
    expect(home.open().branch).not.toBe(branch);
  },
  "lost its last change": async (home) => {
    for (const { taskId } of [PARSER, EXPORT_AGAIN]) {
      home.approvals.delete(taskId);
      await home.batches.withdraw(REPO, taskId);
    }
    await home.pass();
    expect(home.record().open).toBeUndefined();
  },
};

describe("the versions of a batch that has ended", () => {
  it.each(Object.entries(ENDINGS))(
    "stay named for a change approved on one, for two weeks after the batch %s",
    async (_how, end) => {
      const { home, first, second, branch } = await onItsSecondVersion();
      await end(home);
      expect(home.record().open?.branch).not.toBe(branch);

      expect(endedBuiltOnVersions(home.record(), LEGEND).sort()).toEqual([first, second].sort());
      // The first version carried the export's first version, which never merged.
      expect(endedBuiltOnVersions(home.record(), EXPORT.taskId)).not.toContain(first);
      // They say what an approved version was built on, never where a repair may go now.
      expect(builtOnVersions(home.record(), LEGEND)).not.toContain(first);
      expect(builtOnVersions(home.record(), LEGEND)).not.toContain(second);

      home.advance(13 * DAY);
      await home.approve(AXIS);
      await home.pass();
      expect(endedBuiltOnVersions(home.record(), LEGEND)).toEqual(
        expect.arrayContaining([first, second]),
      );

      home.advance(2 * DAY);
      await home.approve({ ...AXIS, head: "9a8b7c6d5e4f30211203f4e5d6c7b8a990817263" });
      await home.pass();
      const last = endedBuiltOnVersions(home.record(), LEGEND);
      expect(last).not.toContain(first);
      expect(last).not.toContain(second);
    },
  );

  it("name a held batch's early run as what a change was built on, never as where its repair may sit, once the batch is closed and the next one formed", async () => {
    const home = setup();
    home.approve(PARSER);
    home.approve(EXPORT);
    await home.pass();
    home.host.report([passed("build"), failed("unit-tests")]);
    await home.pass();
    const held = home.open();
    home.builtOn.set(FIX.head, held.head);
    expect(await home.batches.declareFix(REPO, FIX.taskId, FIX.head)).toBeUndefined();
    const { taskId, branch, head, title, body } = FIX;
    await home.batches.revise(REPO, { taskId, branch, head, title, body });
    await home.pass();
    const run = repairTrialOf(home.record())?.head;
    expect(run).toBeDefined();

    (home.host.pulls.get(31) as StandInPull).state = "closed";
    await home.pass();
    await home.pass();

    expect(home.open().branch).not.toBe(held.branch);
    expect(endedBuiltOnVersions(home.record(), LEGEND)).toContain(run);
    expect(builtOnVersions(home.record(), LEGEND)).not.toContain(run);
  });
});
