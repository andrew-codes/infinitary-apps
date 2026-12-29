import type { BatchChange } from "@shared/batches";
import { describe, expect, it, vi } from "vitest";
import { BatchHostForge } from "../../../tests/helpers/batchHost";
import {
  change,
  type Host,
  host,
  outsidePull,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import { freshDatabase } from "../../../tests/helpers/database";
import { practiceAt, report } from "../../../tests/helpers/practiceAt";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { Batches } from "./batches";
import { type Combined, type CombineInput, combine, LEFT_OUT_WORDS } from "./combine";
import { editedWhereMoved } from "./recommitted";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts/waiting-batch-tip.md): real git against a bare host.
vi.setConfig({ testTimeout: 10_000 });

// Intent: INF-19268's approved plan ("Fit on approval": the app keeps the waiting batch's tip and
// tries only the change that was approved), and the ask that a batch whose changes already fit
// starts at once: it takes the changes on the tip and combines nothing again, a start pressed while
// a change is tried leaves that one to the next batch, and one after the default branch moved takes
// the changes that still go along.

const page = (at: Host, name: string, approvedAt: number) =>
  change(at, {
    taskId: `task-${name}`,
    title: `feat(${name}): a ${name} page`,
    files: { [`src/${name}.ts`]: `export const ${name} = "${name}";\n` },
    approvedAt,
  });

/** Someone else's work, landed on the default branch where the project lives. */
function lands(at: Host, path: string, text: string) {
  run(at.work, "fetch", "--quiet", "origin");
  run(at.work, "checkout", "--quiet", "-B", "newer", "origin/main");
  write(at.work, path, text);
  run(at.work, "add", "-A");
  run(at.work, "commit", "--quiet", "-m", "feat: work landed alone");
  run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
  return run(at.work, "rev-parse", "HEAD");
}

const tried = (reads: readonly CombineInput[]) =>
  reads.flatMap(({ changes }) => changes.map(({ taskId }) => taskId));
const ids = (changes: readonly Pick<BatchChange, "taskId">[] | undefined) =>
  changes?.map(({ taskId }) => taskId);

describe("the waiting batch's tip", () => {
  it("is read back after a restart: only a change approved since is tried, and the batch holds all", async () => {
    const at = host();
    const line = [page(at, "title", 1_000), page(at, "legend", 2_000)];
    await practiceAt(at, { line }).run();

    const reads: CombineInput[] = [];
    const after = practiceAt(at, { line: [...line, page(at, "rows", 3_000)] }, reads);
    await after.run();
    expect(tried(reads)).toEqual(["task-rows"]);
    const batch = await after.form();
    expect(ids(batch?.members)).toEqual(["task-title", "task-legend", "task-rows"]);
    for (const name of ["title", "legend", "rows"])
      expect(run(at.home, "show", `${batch?.head}:src/${name}.ts`)).toBe(
        `export const ${name} = "${name}";`,
      );
  });

  it("starts a batch from what fits while another change is being tried, and leaves that one for the next", async () => {
    const at = host();
    const reads: CombineInput[] = [];
    const rows = page(at, "rows", 3_000);
    let batch: Combined | undefined;
    const home = practiceAt(
      at,
      { line: [page(at, "title", 1_000), page(at, "legend", 2_000)] },
      reads,
      ...[undefined, undefined, undefined],
      async () => {
        if (!batch && reads.at(-1)?.changes[0]?.taskId === "task-rows") batch = await home.form();
      },
    );
    await home.run();
    home.set({ line: [...home.record().line, rows] });
    await home.run();
    expect(ids(batch?.members)).toEqual(["task-title", "task-legend"]);
    expect(batch?.leftOut).toEqual([]);
    expect(run(at.home, "ls-tree", "--name-only", batch?.head ?? "", "src/rows.ts")).toBe("");
  });

  it("starts a batch after the default branch moved from the changes up to the first that no longer fits, trying none", async () => {
    const at = host();
    const reads: CombineInput[] = [];
    const line = [
      page(at, "title", 1_000),
      report(at, "task-report", "'date', 'total', 'tax'", 2_000),
      page(at, "legend", 3_000),
    ];
    const home = practiceAt(at, { line }, reads);
    await home.run();
    const main = lands(at, "src/report.ts", "export const rows = ['date', 'total', 'fee'];\n");
    reads.length = 0;

    const batch = await home.form();
    expect(tried(reads)).toEqual([]);
    expect(batch?.base).toBe(main);
    expect(ids(batch?.members)).toEqual(["task-title"]);
    expect(run(at.home, "show", `${batch?.head}:src/report.ts`)).toBe(
      "export const rows = ['date', 'total', 'fee'];",
    );

    // Not started yet, the next run tries only the two behind it, and tells the one that clashes.
    await home.run();
    expect(tried(reads)).toEqual(["task-report", "task-legend"]);
    expect(home.told.map(({ taskId }) => taskId)).toEqual(["task-report"]);
  });

  it("carries the changes behind one that left over its place, trying none again", async () => {
    const at = host();
    const reads: CombineInput[] = [];
    const [title, legend, rows] = [
      page(at, "title", 1_000),
      page(at, "legend", 2_000),
      page(at, "rows", 3_000),
    ];
    const home = practiceAt(at, { line: [title, legend, rows] }, reads);
    await home.run();
    reads.length = 0;

    home.set({ line: [legend, rows] });
    const batch = await home.form();
    expect(tried(reads)).toEqual([]);
    expect(ids(batch?.members)).toEqual(["task-legend", "task-rows"]);
    expect(run(at.home, "ls-tree", "--name-only", batch?.head ?? "", "src/").split("\n")).toEqual([
      "src/legend.ts",
      "src/parser.ts",
      "src/report.ts",
      "src/rows.ts",
    ]);
  });

  it("keeps an edit two changes both made once the first of them leaves", async () => {
    const at = host();
    const same = "export const rows = ['date', 'total', 'tax'];\n";
    const shared = (name: string, approvedAt: number) =>
      change(at, {
        taskId: `task-${name}`,
        title: `feat(${name}): tax`,
        files: { "src/report.ts": same, [`src/${name}.ts`]: `export const ${name} = 1;\n` },
        approvedAt,
      });
    const [first, second] = [shared("first", 1_000), shared("second", 2_000)];
    const home = practiceAt(at, { line: [first, second] });
    await home.run();
    home.set({ line: [second] });
    await home.run();
    const batch = await home.form();
    expect(ids(batch?.members)).toEqual(["task-second"]);
    expect(run(at.home, "show", `${batch?.head}:src/report.ts`)).toBe(same.trim());
  });

  // Intent: the ask that a start after the default branch moved is quick. Reading whether a carried
  // version kept all of its work merges it again, so only one the move could reach is read.
  it("reads again only the versions that edited a file the move changed, in a commit or in a merge", async () => {
    const at = host();
    const report = "src/report.ts";
    const from = run(at.work, "rev-parse", "origin/main");
    const plain = page(at, "title", 1_000);
    const edited = change(at, {
      taskId: "task-legend",
      title: "feat(legend): columns",
      files: { [report]: "export const rows = ['date', 'legend'];\n" },
      approvedAt: 2_000,
    });
    const other = page(at, "rows", 3_000);
    run(at.work, "checkout", "--quiet", "--detach", plain.head);
    run(at.work, "merge", "--quiet", "--no-commit", other.head);
    write(at.work, report, "export const rows = ['date', 'settled'];\n");
    run(at.work, "add", "-A");
    run(at.work, "commit", "--quiet", "-m", "feat(title): settle the columns");
    const settled = run(at.work, "rev-parse", "HEAD");
    const onto = lands(at, report, "export const rows = ['date', 'total', 'fee'];\n");
    /** A version that merged `others` into `head`; `own` keeps its own files over theirs. */
    const merging = (head: string, own: boolean, ...others: string[]) => {
      run(at.work, "checkout", "--quiet", "--detach", head);
      run(at.work, "merge", "--quiet", ...(own ? ["-s", "ours"] : []), "-m", "merge", ...others);
      return run(at.work, "rev-parse", "HEAD");
    };
    const keptOwn = merging(plain.head, true, onto);
    const tookTheirs = merging(plain.head, false, onto);
    const ofThree = merging(plain.head, false, other.head, page(at, "grid", 4_000).head);
    const later = lands(at, report, "export const rows = ['date', 'total', 'net'];\n");
    const elsewhere = lands(at, "src/other.ts", "export const other = 1;\n");

    const editing = [edited.head, settled];
    const heads = [plain.head, ...editing];
    expect([...(await editedWhereMoved(at.work, from, onto, heads))]).toEqual(editing);
    expect((await editedWhereMoved(at.work, later, elsewhere, heads)).size).toBe(0);
    expect([
      ...(await editedWhereMoved(at.work, onto, later, [plain.head, keptOwn, tookTheirs, ofThree])),
    ]).toEqual([keptOwn, ofThree]);
    // One this clone no longer holds leaves none read, so each counts and is tried again.
    const lost = [plain.head, "1".repeat(40)];
    expect([...(await editedWhereMoved(at.work, from, onto, lost))]).toEqual(lost);
  });

  // Intent: docs/forge.md, "Batches of your own": a change is left out with its reason when its
  // branch is no longer at the approved version, and an outside pull request the project's merge
  // setting refuses is left out to merge alone.
  it("says why a change that cannot go stays out of a batch others start, after the default branch moved too", async () => {
    const at = host();
    const moved = page(at, "legend", 2_000);
    const { change: outside } = outsidePull(at);
    const line = [page(at, "title", 1_000), moved, outside];
    const home = practiceAt(at, { line, ways: { merge: false, squash: true, rebase: true } });
    run(at.work, "checkout", "--quiet", "-B", "again", moved.head);
    write(at.work, "src/legend.ts", "export const legend = 2;\n");
    run(at.work, "commit", "--quiet", "-am", "feat(legend): again");
    run(at.work, "push", "--quiet", "origin", `HEAD:refs/heads/${moved.branch}`);
    await home.run();
    lands(at, "src/other.ts", "export const other = 1;\n");

    const batch = await home.form();
    expect(ids(batch?.members)).toEqual(["task-title"]);
    expect(
      batch?.leftOut.map(({ change: { taskId }, reason, alone }) => [taskId, reason, alone]),
    ).toEqual([
      ["task-legend", LEFT_OUT_WORDS.moved, undefined],
      ["task-review", LEFT_OUT_WORDS.outsideNoMergeCommit, true],
    ]);
  });

  it("leaves a stacked change in line while the one it is stacked on is not tried yet at its new version", async () => {
    const at = host();
    const [title, below] = [page(at, "title", 1_000), page(at, "legend", 2_000)];
    const above: BatchChange = {
      ...change(at, {
        taskId: "task-above",
        title: "feat(above): on the legend",
        files: { "src/above.ts": "export const above = 1;\n" },
        from: below.head,
        approvedAt: 3_000,
      }),
      base: below.branch,
    };
    // The one below goes nowhere at this version, so the one above it cannot go either.
    const home = practiceAt(at, { line: [title, { ...below, head: title.head }, above] });
    await home.run();
    home.set({ line: [title, below, above] });
    const batch = await home.form();
    expect(ids(batch?.members)).toEqual(["task-title"]);
    expect(batch?.leftOut).toEqual([]);
  });

  it("saves an approval, a withdrawal and Pause while a change is being tried, and ends holding what still stands", async () => {
    const at = host();
    const line = [
      page(at, "title", 1_000),
      page(at, "legend", 2_000),
      page(at, "rows", 3_000),
    ] as const;
    const [title, legend, rows] = line;
    const db = freshDatabase();
    const repos = new RepoRegistry(db, at.home);
    seedProject(db, {
      id: "repo-meter",
      name: "meter",
      path: at.home,
      origin: at.bare,
      delivery: "queue-pr",
    });
    const forge = new BatchHostForge();
    const approved = new Set<string>();
    /** The try of the legend change, held until the test lets it go. */
    let reached = () => {};
    let letGo = () => {};
    const trying = new Promise<void>((resolve) => (reached = resolve));
    const held = new Promise<void>((resolve) => (letGo = resolve));
    const batches = new Batches({
      repos,
      forgeFor: () => forge,
      now: () => Date.UTC(2026, 11, 26),
      approved: (taskId, head) => approved.has(`${taskId} ${head}`),
      live: () => true,
      story: async () => ({ region: "", projectText: "" }),
      settle: () => {},
      sentBack: () => {},
      addressMoved: () => {},
      held: () => {},
      note: () => {},
      taskNote: () => {},
      rebuild: () => {},
      practice: true,
      combine: async (input) => {
        const made = await combine(input);
        if (input.changes[0]?.taskId === "task-legend") {
          reached();
          await held;
        }
        return made;
      },
    });
    const approve = (one: BatchChange) => {
      approved.add(`${one.taskId} ${one.head}`);
      return batches.enqueue("repo-meter", one);
    };
    const record = () => batches.record("repo-meter");
    await batches.control("repo-meter", { control: "pause" });
    await approve(title);
    await approve(legend);
    void batches.pass("repo-meter");
    await trying;

    // Each write is asked and saved while that try still runs.
    await approve(rows);
    await batches.control("repo-meter", { control: "resume" });
    await batches.control("repo-meter", { control: "pause" });
    approved.delete(`task-title ${title.head}`);
    await batches.withdraw("repo-meter", "task-title");
    expect(record().paused).toBeDefined();
    expect(ids(record().line)).toEqual(["task-legend", "task-rows"]);

    letGo();
    await batches.pass("repo-meter");
    await batches.fitted("repo-meter");
    expect(record().checked?.entries.map(({ taskId, state }) => [taskId, state])).toEqual([
      ["task-legend", "fits"],
      ["task-rows", "fits"],
    ]);
    const tip = run(at.home, "rev-parse", "refs/infinitary/practice/head");
    expect(run(at.home, "ls-tree", "--name-only", tip, "src/").split("\n")).toEqual([
      "src/legend.ts",
      "src/parser.ts",
      "src/report.ts",
      "src/rows.ts",
    ]);
    db.close();
  });
});
