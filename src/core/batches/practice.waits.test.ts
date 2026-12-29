import {
  type BatchChange,
  type BatchRebuild,
  type BatchRecord,
  EMPTY_BATCH_RECORD,
} from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { AT, change, host, PARSER, run, write } from "../../../tests/helpers/combineHost";
import { practiceAt, report, SHARED } from "../../../tests/helpers/practiceAt";
import { type CombineInput, combine } from "./combine";
import { combined } from "./line";
import { BatchPractice } from "./practice";
import { BATCH_WORDS } from "./words";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git against a bare host, as practice.test.ts.
vi.setConfig({ testTimeout: 10_000 });

describe("which changes one practice of the waiting line holds back", () => {
  // Intent: INF-17168's ask, from INF-17152's lab copy of a real line: a clashing change waits
  // for an earlier rebuild only when their own edits clash, generated files left out. The
  // rebuilt change carries the open batch's parser, which the slow one clashes with, and both
  // edit one generated file. INF-19268's approved plan drops the wait itself: "several rebuild at
  // once", so a clash of their own, where batches do not write that file again, holds neither.
  it.each([true, false])(
    "with the batches regenerating %s, tells a change past an earlier rebuild it shares a generated file with",
    async (regenerating) => {
      const at = host();
      const built = "src/built.ts";
      write(at.work, ".gitattributes", `${built} linguist-generated\n`);
      write(at.work, built, "export const built = 0;\n");
      run(at.work, "add", "-A");
      run(at.work, "commit", "-qm", "chore: mark the built file generated");
      run(at.work, "push", "--quiet", "origin", "HEAD:refs/heads/main");
      const version = async (changes: BatchChange[], branch: string, onto?: string) => {
        const made = await combine({
          repoDir: at.home,
          defaultBranch: "main",
          changes,
          at: AT,
          ...(onto ? { onto } : {}),
        });
        run(at.home, "push", "--quiet", "origin", `${made.head}:refs/heads/${branch}`);
        return made;
      };
      const member = change(at, { ...PARSER, taskId: "task-member" });
      const batch = await version([member], "infinitary-batch/31");
      const open = combined(EMPTY_BATCH_RECORD, batch, { branch: "infinitary-batch/31", at: AT });
      const edit = (taskId: string, files: Record<string, string>, n: number, from?: string) =>
        change(at, {
          taskId,
          title: `fix: ${taskId}`,
          files,
          approvedAt: n,
          ...(from ? { from } : {}),
        });
      const slow = edit(
        "task-slow",
        { "src/parser.ts": "export const parse = Date.parse;\n", [built]: "slow\n" },
        500,
      );
      const first = report(at, "task-first", "'date', 'total', 'tax'", 600);
      const plain = edit("task-plain", { "src/title.ts": "export const title = 1;\n" }, 700);
      const practiced = await version([plain], "practiced", batch.head);
      const files = { [SHARED]: "export const rows = ['fee'];\n", [built]: "rebuilt\n" };
      const rebuilt = {
        ...edit("task-rebuilt", files, 800, practiced.head),
        onBatch: {
          head: practiced.head,
          members: [member, plain].map(({ taskId, head }) => ({ taskId, head })),
        },
      };
      const home = practiceAt(at, {
        ...open,
        line: [slow, first, plain, rebuilt],
        ...(regenerating ? { regenerated: AT } : {}),
      });
      await home.run();
      expect(home.toldOpen).toEqual([]);
      expect(home.told.map(({ taskId }) => taskId)).toEqual(["task-slow", "task-rebuilt"]);
      const entries = home.snapshot()?.entries;
      expect(entries?.find((entry) => entry.taskId === "task-rebuilt")).toMatchObject({
        state: "rebuilding",
      });
    },
  );

  // Intent: INF-17168's ask: a change joining the line during a check no longer discards the
  // check, and INF-19268's approved plan: an approval joining tries only that change.
  it("tells a clash found while another change joined the line, and tries that change in the same run", async () => {
    const at = host();
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    const joins = report(at, "task-joins", "'date', 'total', 'device'", 3_000);
    const reads: CombineInput[] = [];
    const join = () => reads.length === 1 && home.set({ line: [first, second, joins] });
    const home = practiceAt(
      at,
      { line: [first, second] },
      reads,
      undefined,
      undefined,
      undefined,
      join,
    );
    await home.run();
    expect(home.told.map(({ taskId }) => taskId)).toEqual(["task-second", "task-joins"]);
    await home.run();
    expect(reads.map((read) => read.changes.map(({ taskId }) => taskId))).toEqual([
      ["task-first"],
      ["task-second"],
      ["task-joins"],
    ]);
    expect(home.told).toHaveLength(2);
  });

  // Intent: INF-17168's ask: an unapproved change skips only itself. Once approved it is tried on
  // the tip, behind the change that joined first (INF-19268's approved plan).
  it("practices the line without a change that is not approved, and with it once it is", async () => {
    const at = host();
    const checking = report(at, "task-checking", "'device'", 500);
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    let approved = false;
    const home = practiceAt(at, { line: [checking, first, second] }, [], undefined, (taskId) =>
      taskId === checking.taskId ? approved : true,
    );
    const members = ({ taskId, head }: BatchChange) => ({ taskId, head });
    await home.run();
    expect(home.told.map(({ told }) => [told.taskId, told.members])).toEqual([
      ["task-second", [members(first)]],
    ]);
    approved = true;
    await home.run();
    expect(home.told.slice(1).map(({ told }) => [told.taskId, told.members])).toEqual([
      ["task-checking", [members(first)]],
    ]);
  });

  // Intent: INF-17168's ask, from the captain's words that late rebuilds cause "a lot of rework":
  // a crewmate already asked to rebuild is not asked again because the approval of a change its new
  // version carries is read again for a while.
  it("tells a change once while the approval of one its new version carries is checked again", async () => {
    const at = host();
    const title = change(at, {
      taskId: "task-title",
      title: "feat(report): title",
      files: { "src/title.ts": "export const title = 'Report';\n" },
      approvedAt: 500,
    });
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    let approved = true;
    const reads: CombineInput[] = [];
    const home = practiceAt(at, { line: [title, first, second] }, reads, undefined, (taskId) =>
      taskId === title.taskId ? approved : true,
    );
    await home.run();
    approved = false;
    await home.run();
    expect(home.snapshot()?.entries.at(-1)).toMatchObject({
      taskId: "task-second",
      state: "rebuilding",
    });
    approved = true;
    await home.run();
    const secondTried = reads.filter(({ changes }) => changes.some((one) => one === second));
    expect(secondTried).toHaveLength(1);
    expect(home.told.map(({ taskId, carries }) => [taskId, carries])).toEqual([
      ["task-second", ["feat(report): title", "feat(report): task-first"]],
    ]);
  });

  // Intent: INF-17122's goal, that one pass of the merge question over the approved changes holds
  // the main thread under 50 ms: on a long line a pass takes most of that, so no turn of the event
  // loop may ask any change's question a second time.
  it("asks each change's approval at most once in a turn, while it tells a clash and when it repeats", async () => {
    const at = host();
    const title = change(at, {
      taskId: "task-title",
      title: "feat(report): title",
      files: { "src/title.ts": "export const title = 'Report';\n" },
      approvedAt: 500,
    });
    const first = report(at, "task-first", "'date', 'total', 'tax'", 1_000);
    const second = report(at, "task-second", "'date', 'total', 'fee'", 2_000);
    const turns: string[][] = [];
    let turn: string[] | undefined;
    const home = practiceAt(at, { line: [title, first, second] }, [], undefined, (taskId) => {
      if (!turn) {
        turn = [];
        turns.push(turn);
        setImmediate(() => {
          turn = undefined;
        });
      }
      turn.push(taskId);
      return true;
    });
    await home.run();
    expect(home.told.map(({ taskId }) => taskId)).toEqual(["task-second"]);
    await home.run();
    expect(turns.length).toBeGreaterThan(1);
    expect(turns.filter((asked) => new Set(asked).size < asked.length)).toEqual([]);
  });

  // Intent: INF-17168's ask that an unapproved change skips only itself, for what is stacked on it:
  // an approved change two steps above it waits, rather than being told to recover its branch.
  it("answers wait for a change stacked on one that waits for a change not approved", async () => {
    const id = (digit: string) => digit.repeat(40);
    const stacked = (taskId: string, head: string, on?: BatchChange): BatchChange => ({
      taskId,
      branch: `fm/${taskId}`,
      head: id(head),
      title: `feat: ${taskId}`,
      body: "",
      at: AT,
      ...(on
        ? {
            after: on.taskId,
            base: on.branch,
            admission: {
              approval: `approval-${taskId}`,
              base: id("0"),
              parent: {
                child: id(head),
                task: on.taskId,
                branch: on.branch,
                permission: `approval-${on.taskId}`,
                head: id("0"),
                base: id("9"),
              },
            },
          }
        : {}),
    });
    const checking = stacked("task-checking", "1");
    const parent = stacked("task-parent", "2", checking);
    const child = stacked("task-child", "3", parent);
    const record: BatchRecord = { ...EMPTY_BATCH_RECORD, line: [checking, parent, child] };
    const repo = { id: "repo-meter", path: "/tmp/repo", origin: null } as unknown as RepoView;
    const practice = new BatchPractice({
      options: {
        live: () => true,
        rebuild: () => {},
        stackReplay: () => ({
          original: { head: id("0"), base: id("9") },
          steps: [{ head: parent.head, base: id("9") }],
        }),
      } as never,
      approved: (taskId) => taskId !== checking.taskId,
      record: () => record,
      save: (_id, next) => next,
      stillAt: () => true,
      tellOpen: () => {},
    });
    const probes: Promise<void>[] = [];
    const read = () =>
      practice.stackDisposition(
        repo,
        child.taskId,
        child.head,
        parent.taskId,
        parent.head,
        (job) => {
          const probe = job();
          probes.push(probe);
          return probe;
        },
      );
    expect(read()).toBe("wait");
    await Promise.all(probes);
    expect(probes).toHaveLength(1);
    expect(read()).toBe("wait");
  });
});

// Intent: the captain's ask on the panel's "7 not checked yet", "why we don't check and try to get
// them fit into the batch?", as INF-19268's approved plan answers it in "Fit before checks": "A
// change you approve while its own checks still run is tried at once, and so is a rebuilt version.
// It joins the tip only once its checks pass."
describe("a change approved while its own checks still run", () => {
  const early = (
    at: ReturnType<typeof host>,
    line: BatchChange[],
    running: Set<string>,
    approved?: (taskId: string, head: string) => boolean,
  ) =>
    practiceAt(
      at,
      { line },
      [],
      undefined,
      approved,
      undefined,
      undefined,
      undefined,
      undefined,
      (_taskId, head) => running.has(head),
    );

  it("is told of a clash while they run, on a version that carries only what waits in line", async () => {
    const at = host();
    const first = report(at, "task-first", "'date', 'total', 'tax'", 100);
    const fits = change(at, {
      taskId: "task-fits",
      title: "fix: task-fits",
      files: { "src/fits.ts": "export const fits = 1;\n" },
      approvedAt: 200,
    });
    const clashes = report(at, "task-clashes", "'fee'", 300);
    const home = early(at, [first], new Set([fits.head, clashes.head]));
    await home.run();
    await home.tryEarly(fits);
    await home.tryEarly(clashes);

    expect(home.told).toHaveLength(1);
    expect(home.told[0]).toMatchObject({
      taskId: "task-clashes",
      early: true,
      carries: [first.title],
      told: { members: [{ taskId: "task-first", head: first.head }] },
    });
    const on = home.told[0]?.told.on ?? "";
    expect(run(at.bare, "show", `${on}:${SHARED}`)).toContain("tax");
    expect(() => run(at.bare, "show", `${on}:src/fits.ts`)).toThrow();
    expect(home.record().line.map(({ taskId }) => taskId)).toEqual(["task-first"]);
    expect((await home.form())?.members.map(({ taskId }) => taskId)).toEqual(["task-first"]);
  });

  it("goes on the waiting batch once they pass, and a told one is not told again there", async () => {
    const at = host();
    const first = report(at, "task-first", "'date', 'total', 'tax'", 100);
    const fits = change(at, {
      taskId: "task-fits",
      title: "fix: task-fits",
      files: { "src/fits.ts": "export const fits = 1;\n" },
      approvedAt: 200,
    });
    const clashes = report(at, "task-clashes", "'fee'", 300);
    const running = new Set([fits.head, clashes.head]);
    const home = early(at, [first], running);
    await home.tryEarly(fits);
    await home.tryEarly(clashes);
    running.clear();
    await home.joins(fits);
    await home.joins(clashes);

    expect(home.told.map(({ taskId }) => taskId)).toEqual(["task-clashes"]);
    expect((await home.form())?.members.map(({ taskId }) => taskId)).toEqual([
      "task-first",
      "task-fits",
    ]);
  });

  // A clash with the open batch alone is told by another owner than any other
  // (`BatchRebuilds.tellRebuild`), and its words say the checks still run as well.
  it("is told of a clash with the open batch alone as one whose checks still run", async () => {
    const at = host();
    const carriedBy = report(at, "task-first", "'date', 'total', 'tax'", 100);
    const batch = await combine({
      repoDir: at.home,
      defaultBranch: "main",
      changes: [carriedBy],
      at: AT,
    });
    run(at.home, "push", "--quiet", "origin", `${batch.head}:refs/heads/infinitary-batch/31`);
    const open = combined(EMPTY_BATCH_RECORD, batch, { branch: "infinitary-batch/31", at: AT });
    const clashes = report(at, "task-clashes", "'fee'", 300);
    const home = early(at, [], new Set([clashes.head]));
    home.set(open);
    await home.tryEarly(clashes);

    expect(home.told).toMatchObject([
      { taskId: "task-clashes", early: true, told: { on: batch.head, branch: open.open?.branch } },
    ]);
    expect(home.notes).toEqual([
      {
        taskId: "task-clashes",
        text: BATCH_WORDS.rebuildEarly(home.told[0]?.reason ?? "", batch.head),
      },
    ]);
  });

  describe("and rebuilt on the version it was told", () => {
    const FEES = "src/fees.ts";
    /** A change told while its checks ran, back at a version built on the one it was told. */
    async function comesBack() {
      const at = host();
      const first = report(at, "task-first", "'date', 'total', 'tax'", 100);
      const clashes = report(at, "task-clashes", "'fee'", 300);
      const running = new Set([clashes.head]);
      const ended = new Set<string>();
      const home = early(at, [first], running, (taskId) => !ended.has(taskId));
      await home.tryEarly(clashes);
      const on = home.told[0]?.told as BatchRebuild;
      run(at.work, "fetch", "--quiet", "origin", on.branch);
      const rebuilt = change(at, {
        taskId: "task-clashes",
        title: clashes.title,
        files: {
          [SHARED]: "export const rows = ['date', 'total', 'tax', 'fee'];\n",
          [FEES]: "export const fees = 'rebuilt';\n",
        },
        approvedAt: 300,
        from: on.on,
      });
      running.clear();
      running.add(rebuilt.head);
      return { at, home, first, rebuilt, ended };
    }

    it("is kept out of a batch while it fits, and told once more when a later change clashes with it", async () => {
      const { at, home, rebuilt } = await comesBack();
      await home.tryEarly(rebuilt);
      expect(home.told).toHaveLength(1);
      expect(home.record().line.map(({ taskId }) => taskId)).toEqual(["task-first"]);

      const late = change(at, {
        taskId: "task-late",
        title: "feat(fees): task-late",
        files: { [FEES]: "export const fees = 'late';\n" },
        approvedAt: 400,
      });
      await home.joins(late);
      await home.run();
      expect(home.told).toHaveLength(2);
      expect(home.told[1]).toMatchObject({
        taskId: "task-clashes",
        early: true,
        told: {
          head: rebuilt.head,
          members: [{ taskId: "task-first" }, { taskId: "task-late", head: late.head }],
        },
      });
      expect((await home.form())?.members.map(({ taskId }) => taskId)).toEqual([
        "task-first",
        "task-late",
      ]);
    });

    it("is told nothing over the work of a change it was rebuilt on whose approval ended", async () => {
      const { home, rebuilt, ended } = await comesBack();
      ended.add("task-first");
      await home.tryEarly(rebuilt);
      expect(home.told).toHaveLength(1);
      ended.clear();
      await home.run();
      expect(home.told).toHaveLength(1);
    });
  });

  it.each(["its checks failed", "its approval ended"])("is told nothing once %s", async (ended) => {
    const at = host();
    const first = report(at, "task-first", "'date', 'total', 'tax'", 100);
    const clashes = report(at, "task-clashes", "'fee'", 300);
    const failed = ended === "its checks failed";
    const home = early(
      at,
      [first],
      new Set(failed ? [] : [clashes.head]),
      (taskId) => failed || taskId !== "task-clashes",
    );
    await home.tryEarly(clashes);
    expect(home.told).toEqual([]);
    expect(home.record().rebuilds ?? []).toEqual([]);
  });
});
