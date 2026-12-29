import type { BatchChange, BatchRecord } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { AT, change, type Host, host, run, write } from "../../../tests/helpers/combineHost";
import { practiceAt } from "../../../tests/helpers/practiceAt";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { Forge } from "../forge";
import { appPathsFor } from "../paths";
import { WorkspaceService } from "../workspace/workspaceService";
import { withBatchVersions } from "./branchVersions";
import { type Combined, combine, LEFT_OUT_WORDS, pushBatch } from "./combine";
import { batchCombineInput } from "./combineInput";
import { changeCountFrom } from "./countFrom";
import {
  abandoned,
  asChange,
  carried,
  combined,
  declarationsOf,
  declared,
  enqueue,
  hold,
  merged,
  reopened,
  toldPractice,
  withdraw,
} from "./line";
import { BatchRebuilds } from "./rebuild";
import type { StackReplay } from "./stackReplay";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): each test runs every case of its route, each with
// a few combines on real git against a bare host.
vi.setConfig({ testTimeout: 60_000 });

// Intent: a bug being fixed, in the words it was filed with: a change approved at a version built
// on a batch version the record no longer names goes into the next batch without the work of other
// changes that batch version carried and that left it, or is left out with a reason (docs/forge.md,
// "A change rebuilt on an open batch"). As one rule: the combined version holds the default branch
// and the work of the changes it lists, and nothing of a change that left.
//
// Bounded check: every route by which a batch leaves a version behind, against every set of that
// version's other changes leaving, with that version carrying an earlier version of the change or
// not, and the same change built on another task's version, itself built on that version or not.
// The record steps, its one writer, the marks, the waiting line's try, the combine's input and the
// combine are the app's own, over real git. `combine.ownEarlier.bounded.test.ts` owns what happens to the change's
// own earlier files on a version the batch still offers.

const LABELS = "src/labels.ts";
const NAMES = ["legend", "axis", "export"] as const;
type Name = (typeof NAMES)[number];
type Other = Exclude<Name, "legend">;

/** One file every change edits, each at a line of its own, so work left inside a file is seen too. */
const labels = (of: Partial<Record<Name, string>>) =>
  `${NAMES.flatMap((name) => [of[name] ?? `// ${name}`, "//", "//", "//"]).join("\n")}\n`;
const file = (name: string) => `src/${name}.ts`;

const REPO = { id: "repo-meter", name: "meter" };
const BRANCH = "infinitary-batch/3e1f";
const NEXT = "infinitary-batch/77aa";
const forgeFor = () => ({ defaultBranch: async () => "main" }) as unknown as Forge;

/** The project, the record as the app's one writer saves it, and the batch branch's version. */
class World {
  readonly at: Host = host();
  readonly repo = { ...REPO, path: this.at.home } as RepoView;
  record: BatchRecord = { line: [], leftOut: [], receipts: [] };
  private pushed: string | null = null;
  /** What the approvals prove of a parent's earlier version, where the change is built on one. */
  replay: StackReplay | undefined;
  /** The approved version each task merged at, which closed it. */
  private readonly mergedAt = new Map<string, string>();
  /** Each combine writes its commits at a time of its own, so no two batch versions share one. */
  private clock = AT;

  constructor() {
    run(this.at.work, "config", "user.email", "ada@meter.dev");
    this.onMain({ [LABELS]: labels({}) }, "chore: add the labels");
  }

  save(next: BatchRecord): BatchRecord {
    this.record = withBatchVersions(this.record, next, this.clock);
    return this.record;
  }

  onMain(files: Record<string, string>, words: string): void {
    const { work } = this.at;
    run(work, "fetch", "--quiet", "origin");
    run(work, "checkout", "--quiet", "-B", "main", "origin/main");
    for (const [path, text] of Object.entries(files)) write(work, path, text);
    run(work, "add", "-A");
    run(work, "commit", "-m", words);
    run(work, "push", "origin", "HEAD:refs/heads/main");
    run(work, "fetch", "--quiet", "origin");
  }

  /** A change's first approved version, built on the default branch. */
  first(name: Name): BatchChange {
    return change(this.at, {
      taskId: `task-${name}`,
      title: `feat(chart): add the ${name}`,
      files: { [file(name)]: `${name}\n`, [LABELS]: labels({ [name]: `// ${name}, added` }) },
      approvedAt: NAMES.indexOf(name) + 1,
    });
  }

  /** The legend change's version built on `on`, `merging` another version, its own work on top. */
  approvedOn(
    on: string,
    more: {
      merging?: string | readonly string[];
      /** The merge keeps the branch's own copy of a file both sides changed. */
      keeping?: boolean;
      files?: Record<string, string>;
      stack?: Pick<BatchChange, "after" | "base" | "admission">;
    } = {},
  ) {
    const { work } = this.at;
    run(work, "checkout", "--quiet", "-B", "fm/task-legend", on);
    for (const version of [more.merging ?? []].flat())
      run(work, "merge", ...(more.keeping ? ["-Xours"] : []), "-m", "wip: update", version);
    const now = run(work, "show", `HEAD:${LABELS}`);
    const own = { [LABELS]: `${now.replace(/^\/\/ legend.*$/m, "// legend, again")}\n` };
    for (const [path, text] of Object.entries({
      ...own,
      [file("legend")]: "legend\n",
      [file("key")]: "key\n",
      ...more.files,
    }))
      write(work, path, text);
    run(work, "add", "-A");
    run(work, "commit", "-m", "wip: legend, again");
    run(work, "push", "--force", "origin", "HEAD:refs/heads/fm/task-legend");
    const again: BatchChange = {
      taskId: "task-legend",
      branch: "fm/task-legend",
      head: run(work, "rev-parse", "HEAD"),
      title: "feat(chart): add a legend with a key",
      body: "",
      at: 10,
      ...more.stack,
    };
    this.save(enqueue(this.record, again));
    return again;
  }

  /** The axis change approved again at a version with one more file, built on `on`. */
  axisOn(on: string): BatchChange {
    const { work } = this.at;
    run(work, "config", "user.email", "grace@meter.dev");
    const again = change(this.at, {
      taskId: "task-axis",
      title: "feat(chart): add the axis with its ticks",
      files: { "src/ticks.ts": "ticks\n" },
      from: on,
      author: "Grace Crew",
      approvedAt: 9,
    });
    run(work, "config", "user.email", "ada@meter.dev");
    this.save(enqueue(this.record, again));
    return again;
  }

  /**
   * Why the waiting line's try would have the legend's crewmate told to rebuild, if it would. The
   * try is made only while a batch is open that no change left since it was combined.
   */
  async tried(practice = false): Promise<string[]> {
    const told: string[] = [];
    let record = this.record;
    const rebuilds = new BatchRebuilds({
      options: {
        now: () => this.clock,
        settle: () => {},
        taskNote: () => {},
        forgeFor,
        merged: this.merged,
        ...(practice ? { practice: true } : {}),
        rebuild: ({ change, reason }) => {
          if (change.taskId === "task-legend") told.push(reason);
        },
      },
      record: () => record,
      save: (_id, next) => {
        record = next;
        return next;
      },
      stillAt: () => true,
    });
    await rebuilds.markRebuilt(this.repo, record);
    await rebuilds.tryLine(this.repo);
    return told;
  }

  /** One pass's combine: the marks a pass makes, what the record carries, and the batch pushed. */
  async pass(join: "none" | "fixes" | "line", branch: string): Promise<Combined> {
    const rebuilds = new BatchRebuilds({
      options: { now: () => this.clock, settle: () => {}, taskNote: () => {}, forgeFor },
      record: () => this.record,
      save: (_id, next) => this.save(next),
      stillAt: () => true,
    });
    await rebuilds.markRebuilt(this.repo, this.record);
    this.clock += 60_000;
    const changes = carried(this.record, join, (taskId) => this.mergedAt.has(taskId));
    const fixTasks = new Set(
      changes
        .filter((entry) => declarationsOf(this.record, entry).length > 0)
        .map((entry) => entry.taskId),
    );
    const stackReplay = () => this.replay;
    const result = await combine({
      ...(await batchCombineInput(
        { forgeFor, stackReplay, merged: this.merged },
        this.repo,
        this.record,
      )),
      changes,
      ...(fixTasks.size ? { fixTasks } : {}),
      at: this.clock,
    });
    if (result.members.length) {
      const expected = this.record.open?.branch === branch ? this.pushed : null;
      await pushBatch({ repoDir: this.at.home, branch, head: result.head, expected });
      this.pushed = result.head;
      run(this.at.work, "fetch", "--quiet", "origin");
    }
    this.save(combined(this.record, result, { branch, at: this.clock }));
    return result;
  }

  private readonly merged = (taskId: string) => this.mergedAt.get(taskId);

  leave(names: readonly Name[]): void {
    for (const name of names) this.save(withdraw(this.record, `task-${name}`));
  }

  /** The project's merge writes the batch's commits again on the default branch. */
  mergeBatch(): void {
    const { open } = this.record;
    if (!open) throw new Error("No batch to merge");
    this.onMain(this.files(open.head), "feat: land the batch");
    this.save({ ...this.record, open: { ...open, number: 7 } });
    this.save(merged(this.record, new Map(), this.clock));
    for (const member of open.members) this.mergedAt.set(member.taskId, member.head);
  }

  /** Every file of `version` with its text. */
  files(version: string): Record<string, string> {
    const found: Record<string, string> = {};
    const { home } = this.at;
    run(home, "fetch", "--quiet", "origin");
    for (const line of run(home, "grep", "--no-color", "^", version).split("\n")) {
      const [, path = "", text = ""] = /^([^:]+):(.*)$/.exec(line.slice(version.length + 1)) ?? [];
      found[path] = `${found[path] ?? ""}${text}\n`;
    }
    return found;
  }
}

/** Every way a batch moves on from a version, answering the branch the next combine goes to. */
const ROUTES = {
  "the open batch was combined again": async (at, left) => {
    at.leave(left);
    await at.pass("none", BRANCH);
    return BRANCH;
  },
  "the batch lost its last change": async (at) => {
    at.leave(NAMES);
    at.save(abandoned(at.record, AT));
    return NEXT;
  },
  "the batch was stopped": async (at, left) => {
    at.save(reopened(at.record, AT, true));
    at.leave(left);
    return NEXT;
  },
  "the batch merged": async (at, left) => {
    if (left.length) {
      at.leave([...left, "legend"]);
      await at.pass("none", BRANCH);
    }
    at.mergeBatch();
    return NEXT;
  },
  "the batch held later, and the change is its fix": async (at, left) => {
    at.leave(left);
    await at.pass("none", BRANCH);
    const { head } = at.record.open ?? {};
    if (!head) throw new Error("No batch to hold");
    const checks = ["unit-tests"];
    at.save(hold(at.record, { at: AT, head, reason: "checks", checks }).record);
    at.save(declared(at.record, "task-legend"));
    return BRANCH;
  },
} satisfies Record<string, (at: World, left: readonly Other[]) => Promise<string>>;
type Route = keyof typeof ROUTES;

const OTHERS: readonly Other[] = ["axis", "export"];
const SOME: readonly (readonly Other[])[] = [["export"], ["axis"]];
/**
 * The other changes that leave. Where the batch goes on without both, the change's own earlier
 * version is what it still carries; one that lost its last carries none.
 */
const LEAVING: Record<Route, readonly (readonly Other[])[]> = {
  "the open batch was combined again": [...SOME, OTHERS],
  "the batch lost its last change": [OTHERS],
  "the batch was stopped": [...SOME, OTHERS],
  "the batch merged": [...SOME, []],
  "the batch held later, and the change is its fix": [...SOME, OTHERS],
};
/** The routes on which a batch combined again needs a change left to carry. */
const GOES_ON: readonly Route[] = [
  "the open batch was combined again",
  "the batch held later, and the change is its fix",
];

/** The batch pushed with `names` in it, and its version. */
async function world(names: readonly Name[]): Promise<{ at: World; version: string }> {
  const at = new World();
  for (const name of names) at.save(enqueue(at.record, at.first(name)));
  const { head } = await at.pass("line", BRANCH);
  return { at, version: head };
}

/** The default branch with the work of each change named, and the legend's as it was approved now. */
function holding(at: World, others: readonly Other[], own: boolean): Record<string, string> {
  return {
    ...at.files("origin/main"),
    ...Object.fromEntries(others.map((name) => [file(name), `${name}\n`])),
    ...(own ? { [file("legend")]: "legend\n", [file("key")]: "key\n" } : {}),
    [LABELS]: labels({
      ...Object.fromEntries(others.map((name) => [name, `// ${name}, added`])),
      ...(own ? { legend: "// legend, again" } : {}),
    }),
  };
}

const reasons = (result: Combined) =>
  result.leftOut.map((left) => [left.change.taskId, left.reason]);
const names = (result: Combined) => result.members.map((member) => member.taskId);

describe("a change approved on a version its batch has left", () => {
  const cases = (Object.keys(ROUTES) as Route[]).flatMap((route) =>
    LEAVING[route].map((left) => ({ route, left, leaves: left.join(" and ") || "nothing" })),
  );

  it.each(cases)(
    "goes with its own work and none of a change that left: $route, $leaves gone",
    async ({ route, left }) => {
      // Where nothing left, the change's own earlier version merged with that batch too, and
      // where both others did, only that version keeps a batch going.
      const empties = left.length === OTHERS.length && GOES_ON.includes(route);
      for (const carriesOwn of empties ? [true] : left.length ? [true, false] : [false]) {
        const where = `that version carried ${carriesOwn ? "its earlier version" : "none of it"}`;
        const { at, version } = await world(carriesOwn ? NAMES : OTHERS);
        const branch = await ROUTES[route](at, left);
        const again = at.approvedOn(version);
        const isFix = declarationsOf(at.record, again).length > 0;
        expect(await at.tried(), where).toEqual([]);
        const result = await at.pass(isFix ? "fixes" : "line", branch);
        const stay = OTHERS.filter((name) => !left.includes(name));
        expect(reasons(result), where).toEqual([]);
        expect(result.members.at(-1)?.head, where).toBe(again.head);
        expect(at.files(result.head), where).toEqual(holding(at, stay, true));
      }
    },
  );

  it.each([
    { route: "the open batch was combined again", join: "line", why: LEFT_OUT_WORDS.batchChanged },
    {
      route: "the batch held later, and the change is its fix",
      join: "fixes",
      why: () => LEFT_OUT_WORDS.conflict,
    },
  ] as const)(
    "is left out with a reason where its own work needs what a change that left added: $route",
    async ({ route, join, why }) => {
      const { at, version } = await world(OTHERS);
      const branch = await ROUTES[route](at, ["export"]);
      at.approvedOn(version, { files: { [file("export")]: "export, with the legend\n" } });
      // A fix is judged by the combine alone.
      expect(await at.tried()).toEqual(join === "line" ? [LEFT_OUT_WORDS.clashesBatch] : []);
      const result = await at.pass(join, branch);
      expect(reasons(result)).toEqual([["task-legend", why(version)]]);
      expect(at.files(result.head)).toEqual(holding(at, ["axis"], false));
    },
  );

  // The withdrawn work under the branch clashes with its own replacement, and the change does not.
  it("waits in line with nothing told where only the work that left clashes with the batch", async () => {
    const { at, version } = await world(OTHERS);
    at.leave(["export"]);
    const replaced = change(at.at, {
      taskId: "task-export",
      title: "feat(chart): export the chart as a picture",
      files: { [file("export")]: "export, as a picture\n" },
      approvedAt: 9,
    });
    at.save(enqueue(at.record, replaced));
    await at.pass("line", BRANCH);
    at.approvedOn(version);
    expect(await at.tried()).toEqual([]);
    const result = await at.pass("line", BRANCH);
    expect(reasons(result)).toEqual([]);
    expect(at.files(result.head)).toEqual({
      ...holding(at, ["axis"], true),
      [file("export")]: "export, as a picture\n",
    });
  });

  it("leaves to the combine a change whose branch it would leave out, though the batch also clashes with it", async () => {
    const { at, version } = await world(OTHERS);
    const exported = (text: string) => {
      const files = { [file("export")]: `${text}\n` };
      const title = "feat(chart): export the chart as a picture";
      at.save(
        enqueue(at.record, change(at.at, { taskId: "task-export", title, files, approvedAt: 9 })),
      );
    };
    exported("export, as a picture");
    const newer = (await at.pass("line", BRANCH)).head;
    exported("export, as a drawing");
    await at.pass("line", BRANCH);
    at.approvedOn(version, { merging: newer, keeping: true });
    expect(await at.tried()).toEqual([]);
    const result = await at.pass("line", BRANCH);
    expect(reasons(result)).toEqual([["task-legend", LEFT_OUT_WORDS.departedWork(version)]]);
  });

  it("goes as a change of its own, built on no batch, where that version carried only its earlier one", async () => {
    const { at, version } = await world(["legend"]);
    const branch = await ROUTES["the batch lost its last change"](at);
    at.approvedOn(version);
    const result = await at.pass("line", branch);
    expect(reasons(result)).toEqual([]);
    expect(at.record.open?.members.map((member) => member.onBatch)).toEqual([undefined]);
    expect(at.files(result.head)).toEqual(holding(at, [], true));
  });

  // A crewmate may merge the batch's newer version into a branch built on its older one. `left` is
  // when a change leaves the batch, against the two versions being made: the export one, or the
  // change's own earlier version.
  it.each([
    { left: "between them", goes: false, others: ["axis"] },
    { left: "between them, and was approved there again", goes: true, others: OTHERS },
    { left: "after both", goes: true, others: ["axis"] },
    { left: "never", goes: true, others: OTHERS },
    { left: "between them, its own earlier version", goes: true, others: OTHERS },
  ] satisfies { left: string; goes: boolean; others: readonly Other[] }[])(
    "that also holds a newer version is read against both, where a change left $left",
    async ({ left, goes, others }) => {
      const own = left.endsWith("its own earlier version");
      const { at, version } = await world(own ? NAMES : OTHERS);
      const exported = at.record.open?.members.find((member) => member.taskId === "task-export");
      if (!exported) throw new Error("The batch holds no export");
      if (left.startsWith("between")) at.leave([own ? "legend" : "export"]);
      at.onMain({ "src/clock.ts": "clock\n" }, "feat: add a clock");
      const newer = (await at.pass("none", BRANCH)).head;
      expect(newer).not.toBe(version);
      if (left.endsWith("again")) at.save(enqueue(at.record, asChange(exported)));
      if (left === "after both") at.leave(["export"]);
      at.approvedOn(version, { merging: newer });
      // The combine names the version to drop, which a clash told early would not.
      expect(await at.tried()).toEqual([]);
      const result = await at.pass("line", BRANCH);
      expect(reasons(result)).toEqual(
        goes ? [] : [["task-legend", LEFT_OUT_WORDS.departedWork(version)]],
      );
      expect(at.files(result.head)).toEqual(holding(at, others, goes));
    },
  );

  // A declared fix loses the mark its change had as rebuilt on a batch, and only what its
  // crewmate was told still names the practice version it was rebuilt on.
  it.each([
    { held: "the version under it", later: false },
    { held: "a later version", later: true },
  ])("holds a change that left the line under a fix of $held", async ({ later }) => {
    const { at, version } = await world(["axis"]);
    const exported = at.first("export");
    at.save(enqueue(at.record, exported));
    const practiced = await combine({
      ...(await batchCombineInput({ forgeFor }, at.repo, at.record)),
      changes: [exported],
      priorMembers: at.record.open?.members ?? [],
      onto: version,
      at: AT + 1_000,
    });
    run(at.at.home, "push", "--quiet", "origin", `${practiced.head}:refs/heads/practiced`);
    run(at.at.work, "fetch", "--quiet", "origin");
    const legend = at.first("legend");
    const members = [...(at.record.open?.members ?? []), exported];
    const told = {
      on: practiced.head,
      branch: "refs/infinitary/practice/1a2b",
      members: members.map(({ taskId, head }) => ({ taskId, head })),
    };
    at.save(toldPractice(at.record, legend, told, AT).record);
    at.leave(["export"]);
    const head = later ? (await at.pass("none", BRANCH)).head : version;
    const checks = ["unit-tests"];
    at.save(hold(at.record, { at: AT, head, reason: "checks", checks }).record);
    at.save(declared(at.record, "task-legend"));
    at.approvedOn(practiced.head);
    const result = await at.pass("fixes", BRANCH);
    // Bound to the version that held, it cannot be read from the one it was rebuilt on.
    expect(reasons(result)).toEqual(
      later ? [] : [["task-legend", LEFT_OUT_WORDS.departedWork(practiced.head)]],
    );
    expect(at.files(result.head)).toEqual(holding(at, ["axis"], later));
  });

  it("is left out with a reason where an earlier build kept that version without its changes", async () => {
    const { at, version } = await world(NAMES);
    const branch = await ROUTES["the batch lost its last change"](at);
    const { heldCarried: _carried, ...saved } = at.record;
    at.record = saved;
    at.save(enqueue(at.record, at.first("axis")));
    await at.pass("line", branch);
    at.approvedOn(version);
    expect(await at.tried()).toEqual([]);
    const result = await at.pass("line", branch);
    expect(reasons(result)).toEqual([["task-legend", LEFT_OUT_WORDS.unknownWork(version)]]);
    expect(names(result)).toEqual(["task-axis"]);
  });

  it("is left to the practice where the version under it carries a change still waiting in line", async () => {
    const { at, version } = await world(["axis"]);
    const exported = at.first("export");
    at.save(enqueue(at.record, exported));
    const practiced = await combine({
      ...(await batchCombineInput({ forgeFor }, at.repo, at.record)),
      changes: [exported],
      priorMembers: at.record.open?.members ?? [],
      onto: version,
      at: AT + 1_000,
    });
    run(at.at.home, "push", "--quiet", "origin", `${practiced.head}:refs/heads/practiced`);
    run(at.at.work, "fetch", "--quiet", "origin");
    const told = {
      on: practiced.head,
      branch: "refs/infinitary/practice/1a2b",
      members: [...(at.record.open?.members ?? []), exported].map(({ taskId, head }) => ({
        ...{ taskId, head },
      })),
    };
    at.save(toldPractice(at.record, { taskId: "task-grid", head: version }, told, AT).record);
    at.onMain({ "src/clock.ts": "clock\n" }, "feat: add a clock");
    await at.pass("none", BRANCH);
    at.approvedOn(practiced.head, { files: { [file("export")]: "export, with the legend\n" } });
    expect(await at.tried(true)).toEqual([]);
    // With no practice to judge it, the try does.
    expect(await at.tried()).toEqual([LEFT_OUT_WORDS.clashesBatch]);
  });

  it("is told, by a practice, to rebuild on what its own work clashes with, not what the work that left does", async () => {
    const { at, version } = await world(OTHERS);
    at.leave(OTHERS);
    at.save(abandoned(at.record, AT));
    const again = (name: Other, files: Record<string, string>) =>
      at.save(
        enqueue(
          at.record,
          change(at.at, { taskId: `task-${name}`, title: `feat: ${name}`, files, approvedAt: 5 }),
        ),
      );
    again("axis", { [LABELS]: labels({ legend: "// legend, by the axis" }) });
    again("export", { [file("export")]: "export, as a picture\n" });
    at.approvedOn(version);
    const home = practiceAt(at.at, at.record);
    await home.run();
    expect(home.told.map(({ taskId, told }) => [taskId, told.settles])).toEqual([
      ["task-legend", ["task-axis"]],
    ]);
  });

  it("is told, by a practice of the line, which version to rebuild without", async () => {
    const { at, version } = await world(OTHERS);
    at.leave(["export"]);
    const newer = (await at.pass("none", BRANCH)).head;
    at.save(reopened(at.record, AT, true));
    at.approvedOn(version, { merging: newer });
    const home = practiceAt(at.at, at.record);
    await home.run();
    expect(home.told.map(({ taskId, reason }) => [taskId, reason])).toEqual([
      ["task-legend", LEFT_OUT_WORDS.departedWork(version)],
    ]);
  });
});

// Intent: a bug being fixed, as it was filed: the merge card's line count for a change built on a
// batch version counts what the batch carries of it, in both directions. Built on a version no pass
// offers any more, it counted from where the branch meets the default branch, with the work of the
// other changes that version carried, which the batch leaves out; built on a version that carried
// its own earlier version, it left out that earlier version's files, which the batch carries
// (docs/forge.md, "Line counts on merge cards"). The record steps, the count's bases and the
// count are the app's own, over real git.
describe("the merge card's count of a change approved on a batch version", () => {
  const workspace = new WorkspaceService(appPathsFor(scratchDir("infinitary-batch-count-")));
  /** The legend's lines as the merge card counts them at `head`, read in the crewmate's copy. */
  const counted = async (at: World, head: string) => {
    const { bases, ownEarlier } = changeCountFrom(at.record, "task-legend", head);
    const lines = await workspace.changeLines(at.at.work, head, [], undefined, bases, ownEarlier);
    return lines && { added: lines.added, deleted: lines.deleted };
  };
  // Its own work in every case: the legend and key files, a line each, and its one labels line.
  const OWN = { added: 3, deleted: 1 };

  const cases = [
    ...(Object.keys(ROUTES) as Route[]).flatMap((route) =>
      LEAVING[route].map((left) => ({ route, left, leaves: left.join(" and ") || "nothing" })),
    ),
    { route: "the open batch still stands at it", left: [], leaves: "nothing" },
  ] satisfies {
    route: Route | "the open batch still stands at it";
    left: readonly Other[];
    leaves: string;
  }[];

  it.each(cases)("counts its own work alone: $route, $leaves gone", async ({ route, left }) => {
    const empties =
      route !== "the open batch still stands at it" &&
      left.length === OTHERS.length &&
      GOES_ON.includes(route);
    const stays = route === "the open batch still stands at it";
    for (const carriesOwn of empties || stays ? [true] : left.length ? [true, false] : [false]) {
      const where = `that version carried ${carriesOwn ? "its earlier version" : "none of it"}`;
      const { at, version } = await world(carriesOwn ? NAMES : OTHERS);
      if (route !== "the open batch still stands at it") await ROUTES[route](at, left);
      const again = at.approvedOn(version);
      expect(await counted(at, again.head), where).toEqual(OWN);
    }
  });
});

describe("a change built on another task's version, and on a version its batch has left", () => {
  const stack = { after: "task-axis", base: "fm/task-axis" };

  const cases = (["its first version", "one built on the older batch version"] as const).flatMap(
    (parent) =>
      (["older", "older and the newer"] as const).flatMap((holds) =>
        (["left", "stands"] as const).flatMap((other) =>
          (["a change in line", "a held batch's fix"] as const).map((as) => ({
            ...{ parent, holds, other, as },
          })),
        ),
      ),
  );
  it.each(cases)(
    "goes without work that left, or not at all: on $parent, holding the $holds, the export $other, as $as",
    async ({ parent, holds, other, as }) => {
      // Whether the older version carried an earlier version of the change's own too.
      for (const carriesOwn of [true, false]) {
        const { at, version } = await world(carriesOwn ? NAMES : OTHERS);
        const first = at.record.open?.members.find((member) => member.taskId === "task-axis");
        if (other === "left") at.leave(["export"]);
        if (carriesOwn) at.leave(["legend"]);
        at.onMain({ "src/clock.ts": "clock\n" }, "feat: add a clock");
        const again = parent === "its first version" ? undefined : at.axisOn(version);
        const newer = (await at.pass("line", BRANCH)).head;
        const isFix = as !== "a change in line";
        if (isFix) {
          const checks = ["unit-tests"];
          at.save(hold(at.record, { at: AT, head: newer, reason: "checks", checks }).record);
          at.save(declared(at.record, "task-legend"));
        }
        const both = holds !== "older";
        at.approvedOn(again?.head ?? version, { stack, ...(both ? { merging: newer } : {}) });
        const result = await at.pass(isFix ? "fixes" : "line", BRANCH);
        // Only a version its batch carries at the axis version now stands in for the axis branch.
        const why =
          !again && (isFix || !both)
            ? LEFT_OUT_WORDS.behindBase(first?.head ?? "")
            : both && other === "left"
              ? LEFT_OUT_WORDS.departedWork(version)
              : undefined;
        const where = `that version carried ${carriesOwn ? "its earlier version" : "none of it"}`;
        expect(reasons(result), where).toEqual(why ? [["task-legend", why]] : []);
        expect(at.files(result.head), where).toEqual({
          ...holding(at, other === "left" ? ["axis"] : OTHERS, !why),
          ...(again ? { "src/ticks.ts": "ticks\n" } : {}),
        });
        if (!why)
          expect(result.members.at(-1)?.credit, where).toEqual({
            author: { name: "Ada Crew", email: "ada@meter.dev" },
            coAuthors: [],
          });
      }
    },
  );

  // That task's version holds the change's own earlier file, from the batch version it was built
  // on, and the open batch does not.
  it.each([
    { told: "waits in line with nothing told", exported: { [file("export")]: "export\n" } },
    {
      told: "is told of a clash",
      exported: { [file("key")]: "key, by the export\n" },
      clash: true,
    },
  ])(
    "edits its own earlier file once that task merged, and $told",
    async ({ exported, clash = false }) => {
      const { at, version } = await world(["axis", "legend"]);
      at.leave(["legend"]);
      const axis = at.axisOn(version);
      await at.pass("line", BRANCH);
      at.mergeBatch();
      const title = "feat(chart): export the chart";
      at.save(
        enqueue(
          at.record,
          change(at.at, { taskId: "task-export", title, files: exported, approvedAt: 9 }),
        ),
      );
      await at.pass("line", NEXT);
      const files = { [file("legend")]: "legend, again\n" };
      at.approvedOn(axis.head, { stack: { after: "task-axis" }, files });
      expect(await at.tried()).toEqual(clash ? [LEFT_OUT_WORDS.clashesBatch] : []);
      const result = await at.pass("line", NEXT);
      expect(names(result)).toEqual(["task-export", ...(clash ? [] : ["task-legend"])]);
      expect(at.files(result.head)).toEqual({
        ...holding(at, [], !clash),
        ...exported,
        ...(clash ? {} : files),
        [LABELS]: labels({
          axis: "// axis, added",
          ...(clash ? {} : { legend: "// legend, again" }),
        }),
      });
    },
  );

  // The axis version it is built on dropped a file its first one had, which that batch carried.
  it("is left out where the older batch version brings back what the task's own version dropped", async () => {
    const at = new World();
    const axis = { taskId: "task-axis", title: "feat(chart): add the axis", approvedAt: 2 };
    const files = { [file("axis")]: "axis\n" };
    at.save(
      enqueue(at.record, change(at.at, { ...axis, files: { ...files, "src/scale.ts": "s\n" } })),
    );
    const older = (await at.pass("line", BRANCH)).head;
    const now = change(at.at, { ...axis, files });
    at.save(enqueue(at.record, now));
    const newer = (await at.pass("line", BRANCH)).head;
    at.approvedOn(now.head, { stack, merging: [older, newer] });
    const result = await at.pass("line", BRANCH);
    expect(reasons(result)).toEqual([["task-legend", LEFT_OUT_WORDS.departedWork(older)]]);
    expect(Object.keys(at.files(result.head))).not.toContain("src/scale.ts");
  });

  it.each([
    { other: "left", with: "alone", goes: false },
    { other: "stands", with: "alone", goes: true },
    { other: "stands", with: "beside the replaced version", goes: true },
  ])(
    "brings back no replaced version of that task beside a batch version that carried the export $with, which $other",
    async ({ goes, with: beside }) => {
      const at = new World();
      const retired = change(at.at, {
        taskId: "task-old",
        title: "feat(chart): add an old scale",
        files: { "src/scale.ts": "scale\n" },
        approvedAt: 1,
      });
      const files = { [file("axis")]: "axis\n", [LABELS]: labels({ axis: "// axis, added" }) };
      const axis = { taskId: "task-axis", title: "feat(chart): add the axis", approvedAt: 2 };
      const replaced = change(at.at, { ...axis, files, from: retired.head });
      if (beside !== "alone") at.save(enqueue(at.record, replaced));
      at.save(enqueue(at.record, at.first("export")));
      const version = (await at.pass("line", BRANCH)).head;
      at.onMain({ "src/clock.ts": "clock\n" }, "feat: add a clock");
      const main = run(at.at.work, "rev-parse", "origin/main");
      if (!goes) at.leave(["export"]);
      const now = change(at.at, { ...axis, files });
      at.save(enqueue(at.record, now));
      await at.pass("line", BRANCH);
      at.approvedOn(replaced.head, {
        merging: version,
        stack: { ...stack, admission: { approval: "legend-click", base: replaced.head } },
      });
      at.replay = {
        original: { head: replaced.head, base: retired.head },
        steps: [{ head: now.head, base: main }],
      };
      const result = await at.pass("line", BRANCH);
      expect(reasons(result)).toEqual(
        goes ? [] : [["task-legend", LEFT_OUT_WORDS.departedWork(version)]],
      );
      expect(at.files(result.head)).toEqual(
        holding(at, goes ? ["axis", "export"] : ["axis"], goes),
      );
    },
  );
});
