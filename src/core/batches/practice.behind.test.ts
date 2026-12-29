import type { BatchChange, BatchRebuild } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { AT, change, type Host, host, run, write } from "../../../tests/helpers/combineHost";
import { practiceAt, report, SHARED, type Told } from "../../../tests/helpers/practiceAt";
import { combine, LEFT_OUT_WORDS } from "./combine";
import { builtOnBatch, carried, combined, enqueue, rebuildTold } from "./line";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, as practice.test.ts.
vi.setConfig({ testTimeout: 10_000 });

// Intent: INF-17171, the captain's answer on INF-17152's card, "Behind every change that fits;
// start now": a clashing change is told to rebuild on a version carrying every waiting change
// that fits, and goes in line behind them, so its return pushes none of them out.

const list = (name: string) => `src/lists/${name}.ts`;
const lists = (names: readonly string[], text: string) =>
  Object.fromEntries(names.map((name) => [list(name), `export const files = "${text}";\n`]));
const ids = (changes: readonly { taskId: string }[]) => changes.map(({ taskId }) => taskId);

/** The change back in line at a new version of `files` built on the version it was told. */
function comesBack(
  at: Host,
  home: ReturnType<typeof practiceAt>,
  old: BatchChange,
  told: BatchRebuild,
  files: Record<string, string>,
  admitted: number,
): BatchChange {
  run(at.work, "fetch", "--quiet", "origin", told.branch);
  const rebuilt = change(at, {
    taskId: old.taskId,
    title: old.title,
    files,
    approvedAt: old.at,
    from: told.on,
  });
  const onBatch = builtOnBatch(home.record(), old.taskId, told.on);
  home.set(enqueue(home.record(), { ...rebuilt, admitted, ...(onBatch ? { onBatch } : {}) }));
  return rebuilt;
}

describe("a change told to rebuild while others wait", () => {
  // The lab copy of INF-16995's return at 12:53 PM on Dec 23: approved before four changes that
  // fit, it edits a list each of them edits, and clashes with one approved before it.
  it("is told a version carrying the four later changes that fit, and pushes none of them out when it comes back", async () => {
    const at = host();
    const later = ["INF-16757", "INF-16591", "INF-16748", "INF-16186"];
    write(at.work, "README.md", "Lists\n");
    for (const [path, text] of Object.entries(lists(later, "main"))) write(at.work, path, text);
    run(at.work, "add", "-A");
    run(at.work, "commit", "-qm", "chore: start the lists");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const first = report(at, "INF-FIRST", "'date', 'total', 'tax'", 1_000);
    const rebuilds = change(at, {
      taskId: "INF-16995",
      title: "chore(checks): stop per-file lists failing batches",
      files: { [SHARED]: "export const rows = ['split'];\n", ...lists(later, "split") },
      approvedAt: 2_000,
    });
    const four = later.map((taskId, index) =>
      change(at, {
        taskId,
        title: `feat(lists): ${taskId}`,
        files: lists([taskId], taskId),
        approvedAt: 3_000 + index,
      }),
    );
    const home = practiceAt(at, { line: [first, rebuilds, ...four] });
    await home.run();
    expect(home.told.map(({ told }) => [told.taskId, ids(told.members)])).toEqual([
      ["INF-16995", ["INF-FIRST", ...later]],
    ]);
    const [{ told }] = home.told as [Told];
    // Its instruction is not repeated while its crewmate works.
    await home.run();
    expect(home.told).toHaveLength(1);

    comesBack(
      at,
      home,
      rebuilds,
      told,
      { [SHARED]: "export const rows = ['tax', 'split'];\n", ...lists(later, "split again") },
      9_000,
    );
    await home.run();
    expect(home.told).toHaveLength(1);
    expect(home.snapshot()?.entries.map(({ taskId, state }) => [taskId, state])).toEqual(
      ["INF-FIRST", ...later, "INF-16995"].map((taskId) => [taskId, "fits"]),
    );
    const batch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: carried(home.record()),
      at: AT,
    });
    expect(batch.leftOut).toEqual([]);
    expect(ids(batch.members)).toEqual(["INF-FIRST", ...later, "INF-16995"]);
  });

  // The captain's Nov 28 choice, kept: a batch forms on time, and the late rebuild goes next.
  it("lets the batch form on time with every change that fits, telling the change still being rebuilt nothing more", async () => {
    const at = host();
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    const title = change(at, {
      taskId: "task-title",
      title: "feat(report): title",
      files: { "src/title.ts": "export const title = 'Report';\n" },
      approvedAt: 3_000,
    });
    const home = practiceAt(at, { line: [first, second, title] });
    await home.run();
    expect(home.told).toHaveLength(1);
    const batch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: carried(home.record()),
      at: AT,
    });
    expect(ids(batch.members)).toEqual(["task-first", "task-title"]);
    home.set(combined(home.record(), batch, { branch: "infinitary-batch/31", at: AT }));
    expect(rebuildTold(home.record(), second)).toBe(true);
  });

  // A version carrying many changes must not send its crewmate elsewhere each time one moves.
  it("is told again when the change it clashes with leaves, never when another its version carries does", async () => {
    const at = host();
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    const third = report(at, "task-third", "'date', 'total', 'device'", 500);
    const title = change(at, {
      taskId: "task-title",
      title: "feat(report): title",
      files: { "src/title.ts": "export const title = 'Report';\n" },
      approvedAt: 3_000,
    });
    const home = practiceAt(at, { line: [first, second, title] });
    await home.run();
    home.set({ line: [first, second] });
    await home.run();
    expect(home.told.map(({ told }) => ids(told.members))).toEqual([["task-first", "task-title"]]);
    home.set({ line: [third, second] });
    await home.run();
    expect(home.told.map(({ told }) => ids(told.members))).toEqual([
      ["task-first", "task-title"],
      ["task-third"],
    ]);
  });

  // One rebuild, not two: brought up to date with the default branch alone, it would clash again
  // with the change that fits.
  it("is told a version carrying the changes that fit when it clashes with the default branch and with one of them", async () => {
    const at = host();
    const second = change(at, {
      taskId: "task-second",
      title: "feat(report): fee",
      files: {
        [SHARED]: "export const rows = ['fee'];\n",
        "src/title.ts": "export const title = 'Fees';\n",
      },
      approvedAt: 1_000,
    });
    run(at.work, "checkout", "--quiet", "-B", "main", "origin/main");
    write(at.work, SHARED, "export const rows = ['date', 'net'];\n");
    run(at.work, "commit", "-qam", "feat(report): show the net");
    run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
    const title = change(at, {
      taskId: "task-title",
      title: "feat(report): title",
      files: { "src/title.ts": "export const title = 'Report';\n" },
      approvedAt: 2_000,
    });
    const home = practiceAt(at, { line: [second, title] });
    await home.run();
    expect(home.told.map(({ told, reason }) => [ids(told.members), reason])).toEqual([
      [["task-title"], LEFT_OUT_WORDS.aheadInLine(title.title)],
    ]);
  });
});
