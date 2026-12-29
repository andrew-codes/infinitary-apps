import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { type BatchChange, EMPTY_BATCH_RECORD } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import { describe, expect, it, vi } from "vitest";
import { AT, type Host, host, run, write } from "../../../tests/helpers/combineHost";
import { practiceAt } from "../../../tests/helpers/practiceAt";
import type { Forge } from "../forge";
import type { BatchBranchVersion } from "./branchVersions";
import { type Combined, combine, LEFT_OUT_WORDS } from "./combine";
import { batchCombineInput } from "./combineInput";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): each test runs one kind of dropped work through every
// way its cases take, each with one or two combines on real git against a bare host.
vi.setConfig({ testTimeout: 60_000 });

// Intent: a bug being fixed, in the words it was filed with: a change built on another change's
// earlier version, then rebuilt on a batch version that carries the newer one, goes into the batch
// without what the newer version dropped, or is left out with a reason (docs/forge.md, "A change
// rebuilt on an open batch"). As one rule: a batch holds nothing that an earlier version of the
// change under a member had and its approved version dropped, and a member whose branch brings
// none of it back goes in with all of its own work.
//
// Bounded check: every kind of work below, against both ways the newer version was written, both
// ways the change took it in, that version ahead in the batch or merged, and the change keeping
// what was dropped or following the newer version. The combine's input and the combine are the
// app's own, over real git; each version's files are typed.

const LABELS = "src/labels.ts";
const UNITS = "src/units.ts";
const OLD = "src/old.ts";
const STEPS = "src/steps.ts";
const PICTURE = "src/axis.png";
/** Where the key change moves a file it found. */
const MOVED_SCALE = "src/parts/scale.ts";
const MOVED_STEPS = "src/parts/steps.ts";

/** A file's text at one version; null where that version has no such file. */
type Files = Record<string, string | null>;

/** One file both changes edit, each at a line of its own. */
const labels = (axis: readonly string[], key: boolean) =>
  `${["// labels", ...axis, "//", "//", "//", key ? "// key, added" : "// key", "//"].join("\n")}\n`;

/** Long enough that git still reads it as the same file once moved, with both sides of a clash in it. */
const steps = (last: string) =>
  `// Every step the chart takes, in the order it takes them.
// Each one needs what the step above it left on the page,
// so a new step goes after those it reads and before done.
draw();
save();
//
//
//
${last}
`;
const MAIN: Files = {
  [UNITS]: 'export const unit = "m";\n',
  [OLD]: "export const old = 1;\n",
  [STEPS]: steps("done();"),
};

type Kind = {
  /** The axis change's earlier version and its approved one, over the default branch and `src/axis.ts`. */
  first: Files;
  now: Files;
  /** The lines each has in the shared file. */
  axis: { first: readonly string[]; now: readonly string[] };
  /** What the key change writes over each version of a file the axis change wrote. */
  own?: { first: Files; now: Files };
  /** What the default branch changed after both were written. */
  later?: Files;
  /** The files the change would bring dropped work back in. */
  back: readonly string[];
};
const AXIS = { first: ["// axis"], now: ["// axis"] };

const KINDS = {
  "a file of its own": {
    first: { "src/scale.ts": "scale\n" },
    now: {},
    axis: AXIS,
    back: ["src/scale.ts"],
  },
  "a line beside one it kept": {
    first: {},
    now: {},
    axis: { first: ["// axis", "// scale"], now: ["// axis"] },
    back: [LABELS],
  },
  "a line with the change's own right under it": {
    first: { [STEPS]: steps("scale();\ndone();") },
    now: {},
    axis: AXIS,
    own: {
      first: { [STEPS]: steps("scale();\nkey();\ndone();") },
      now: { [STEPS]: steps("key();\ndone();") },
    },
    back: [STEPS],
  },
  "an edit of a line the default branch has": {
    first: { [UNITS]: 'export const unit = "ft";\n' },
    now: {},
    axis: AXIS,
    back: [UNITS],
  },
  "an edit it made another way": {
    first: { [UNITS]: 'export const unit = "ft";\n' },
    now: { [UNITS]: 'export const unit = "km";\n' },
    axis: AXIS,
    back: [UNITS],
  },
  // The versions alone do not say whether the change rewrote the dropped line or the one before it.
  "an edit the change wrote over": {
    first: { [UNITS]: 'export const unit = "ft";\n' },
    now: {},
    axis: AXIS,
    own: { first: { [UNITS]: 'export const unit = "yd";\n' }, now: {} },
    back: [UNITS],
  },
  "an edit in a file the change deletes": {
    first: { [UNITS]: 'export const unit = "ft";\n' },
    now: {},
    axis: AXIS,
    own: { first: {}, now: { [UNITS]: null } },
    back: [UNITS],
  },
  "one more of a line the file has": {
    first: { [STEPS]: steps("save();\ndone();") },
    now: {},
    axis: AXIS,
    back: [STEPS],
  },
  "taking a file away": { first: { [OLD]: null }, now: {}, axis: AXIS, back: [OLD] },
  "taking away a file the default branch changed since": {
    first: { [OLD]: null },
    now: {},
    axis: AXIS,
    later: { [OLD]: "export const old = 2;\n" },
    back: [OLD],
  },
  "a picture it drew another way": {
    first: { [PICTURE]: "\0PNG, first\n" },
    now: { [PICTURE]: "\0PNG, now\n" },
    axis: AXIS,
    back: [PICTURE],
  },
  "a file of its own, which the change moved": {
    first: { "src/scale.ts": "scale\n" },
    now: {},
    axis: AXIS,
    own: { first: { "src/scale.ts": null, [MOVED_SCALE]: "scale\n" }, now: {} },
    back: [MOVED_SCALE],
  },
  "a line in a file the change moved": {
    first: { [STEPS]: steps("scale();\ndone();") },
    now: {},
    axis: AXIS,
    own: {
      first: { [STEPS]: null, [MOVED_STEPS]: steps("scale();\ndone();") },
      now: { [STEPS]: null, [MOVED_STEPS]: steps("done();") },
    },
    back: [MOVED_STEPS],
  },
  "a line with the change's own right under it, in a file the change moved": {
    first: { [STEPS]: steps("scale();\ndone();") },
    now: {},
    axis: AXIS,
    own: {
      first: { [STEPS]: null, [MOVED_STEPS]: steps("scale();\nkey();\ndone();") },
      now: { [STEPS]: null, [MOVED_STEPS]: steps("key();\ndone();") },
    },
    back: [MOVED_STEPS],
  },
  "a line it wrote another way, in a file the change moved": {
    first: { [STEPS]: steps("scale();\ndone();") },
    now: { [STEPS]: steps('scale("m");\ndone();') },
    axis: AXIS,
    own: {
      first: { [STEPS]: null, [MOVED_STEPS]: steps("scale();\ndone();") },
      now: { [STEPS]: null, [MOVED_STEPS]: steps('scale("m");\ndone();') },
    },
    back: [MOVED_STEPS],
  },
  "an edit beside one it made another way, in a file the change moved": {
    first: { [STEPS]: steps("scale();\ndone();").replace("save();", 'save("m");') },
    now: { [STEPS]: steps('scale("m");\ndone();') },
    axis: AXIS,
    own: {
      first: {
        [STEPS]: null,
        [MOVED_STEPS]: steps("scale();\ndone();").replace("save();", 'save("m");'),
      },
      now: { [STEPS]: null, [MOVED_STEPS]: steps('scale("m");\nkey();\ndone();') },
    },
    back: [MOVED_STEPS],
  },
} satisfies Record<string, Kind>;

/** The files of a version: the default branch's, then the axis change's, then the key change's own. */
function files(kind: Kind, at: "main" | "first" | "now", own: boolean, later = false): Files {
  const axis = at === "main" ? [] : kind.axis[at];
  return {
    ...MAIN,
    ...(later ? kind.later : {}),
    ...(at === "main" ? {} : { "src/axis.ts": "axis\n", ...kind[at] }),
    ...(own ? { "src/key.ts": "key\n" } : {}),
    ...(own && at !== "main" ? kind.own?.[at] : {}),
    [LABELS]: labels(axis, own),
  };
}

class Project {
  readonly at: Host = host();
  /** What the project started with, which no version touches. */
  private readonly start = this.read(this.at.work, "origin/main");

  constructor(private readonly kind: Kind) {
    this.commit("main", "origin/main", files(kind, "main", false));
  }

  /** A version of `branch` holding exactly `next`, on `from` and, where it merges one, on `merging` too. */
  commit(branch: string, from: string, next: Files, merging?: string): string {
    const { work } = this.at;
    run(work, "checkout", "--quiet", "-B", branch, from);
    if (merging) run(work, "merge", "--quiet", "-s", "ours", "-m", "wip: update", merging);
    for (const path of run(work, "ls-files").split("\n"))
      if (next[path] == null && !(path in this.start)) rmSync(join(work, path));
    for (const [path, text] of Object.entries(next)) if (text !== null) write(work, path, text);
    run(work, "add", "-A");
    run(work, "commit", "--quiet", "--allow-empty", "-m", `wip: ${branch}`);
    run(work, "push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`);
    return run(work, "rev-parse", "HEAD");
  }

  approved(taskId: string, head: string, more: Partial<BatchChange> = {}): BatchChange {
    const title = `feat(chart): add the ${taskId.slice(5)}`;
    return { taskId, branch: taskId, head, title, body: "", at: 1, ...more };
  }

  /** One combine onto `branch`: the default branch, or it once the axis change merged at `merged`. */
  async combine(
    changes: readonly BatchChange[],
    more: {
      merged?: string;
      /** Every version the record names of the axis change. */
      parents?: readonly string[];
      branch?: string;
      /** The held batch's version the last change is the declared fix of. */
      held?: BatchBranchVersion;
    } = {},
  ): Promise<Combined> {
    const defaultBranch = async () => more.branch ?? "main";
    return combine({
      ...(await batchCombineInput(
        {
          forgeFor: () => ({ defaultBranch }) as unknown as Forge,
          merged: (taskId) => (taskId === "task-axis" ? more.merged : undefined),
          parentVersions: () => more.parents ?? [],
        },
        { id: "repo-meter", name: "meter", path: this.at.home } as RepoView,
        EMPTY_BATCH_RECORD,
      )),
      changes,
      ...(more.held
        ? {
            held: [more.held.head],
            versions: [more.held],
            fixTasks: new Set([changes.at(-1)?.taskId ?? ""]),
          }
        : {}),
      at: AT,
    });
  }

  /** The batch pushed, for a crewmate to merge. */
  pushed(batch: Combined) {
    run(this.at.home, "push", "--quiet", "--force", "origin", `${batch.head}:refs/heads/batch`);
    run(this.at.work, "fetch", "--quiet", "origin", "batch");
    const members = batch.members.map(({ taskId, head }) => ({ taskId, head }));
    return { head: batch.head, members };
  }

  /** Each file of `version` with its text, but for those the project started with. */
  read(dir: string, version: string): Files {
    const paths = run(dir, "ls-tree", "-r", "--name-only", version)
      .split("\n")
      .filter((path) => !(path in (this.start ?? {})));
    const input = paths.map((path) => `${version}:${path}\n`).join("");
    let rest = execFileSync("git", ["-C", dir, "cat-file", "--batch"], { input }).toString(
      "latin1",
    );
    return Object.fromEntries(
      paths.map((path) => {
        const [header = "", size = ""] = /^\w+ blob (\d+)\n/.exec(rest) ?? [];
        const text = rest.slice(header.length, header.length + Number(size));
        rest = rest.slice(header.length + text.length + 1);
        return [path, text];
      }),
    );
  }

  /** What a combine's version holds, against the axis change as approved and, where `own`, the key change. */
  holds(result: Combined, own: boolean, more: Files = {}): { held: Files; expected: Files } {
    const expected = { ...files(this.kind, "now", own, this.kind.later !== undefined), ...more };
    return {
      held: this.read(this.at.home, result.head),
      expected: Object.fromEntries(Object.entries(expected).filter(([, text]) => text !== null)),
    };
  }
}

const reasons = (result: Combined) =>
  result.leftOut.map((left) => [left.change.taskId, left.reason]);
const KEY = { after: "task-axis", base: "task-axis", at: 2 };

describe("a change built on another change's earlier version, which later dropped work", () => {
  it.each((Object.keys(KINDS) as (keyof typeof KINDS)[]).map((dropped) => ({ dropped })))(
    "goes with its own work and none of it, or is left out with a reason: $dropped",
    async ({ dropped }) => {
      const kind: Kind = KINDS[dropped];
      const later = kind.later !== undefined;
      const project = new Project(kind);
      const first = project.commit("task-axis", "origin/main", files(kind, "first", false));
      const own = project.commit("own", first, files(kind, "first", true));
      const again = project.commit("task-axis", "origin/main", files(kind, "now", false));
      const onTop = project.commit("on-top", first, files(kind, "now", false));
      if (later) project.commit("main", "origin/main", files(kind, "main", false, true));
      // The merge wrote the newer version's commit again on the default branch.
      project.commit("landed", "origin/main", files(kind, "now", false, later));
      for (const now of [again, onTop]) {
        const branch = now === onTop ? "on-top" : "task-axis";
        const axis = project.approved("task-axis", now, { branch });
        const onBatch = project.pushed(await project.combine([axis]));
        // Git's own merge of a version written on top of the first takes out what that one did.
        for (const took of now === onTop || later ? [onBatch.head] : [onBatch.head, now])
          for (const at of ["first", "now"] as const) {
            const goes = at === "now";
            const head = project.commit(
              "task-key",
              own,
              files(kind, at, true, later && goes),
              took,
            );
            const key = project.approved("task-key", head, {
              ...KEY,
              ...(took === now ? {} : { onBatch }),
            });
            const parents = [first, again, onTop];
            const why = LEFT_OUT_WORDS.parentDropped(
              { version: first, files: [...kind.back] },
              now,
            );
            for (const result of [
              await project.combine([axis, key], { parents }),
              await project.combine([key], { parents, merged: now, branch: "landed" }),
            ]) {
              const where = [
                now === onTop ? "written on top of the first" : "written again",
                took === now ? "merged itself" : "merged with its batch version",
                goes ? "its work followed" : "the first one's work kept",
                result.members[0] === undefined || result.members[0].taskId === "task-key"
                  ? "already merged"
                  : "ahead",
              ].join(", ");
              expect(reasons(result), where).toEqual(goes ? [] : [["task-key", why]]);
              const { held, expected } = project.holds(result, goes);
              expect(held, where).toEqual(expected);
            }
          }
      }
    },
  );

  /** The axis change's earlier version had a scale of its own; its approved one does not. */
  const scaled = () => {
    const kind: Kind = KINDS["a file of its own"];
    const project = new Project(kind);
    const first = project.commit("task-axis", "origin/main", files(kind, "first", false));
    const now = project.commit("task-axis", "origin/main", files(kind, "now", false));
    return { kind, project, first, now, axis: project.approved("task-axis", now) };
  };
  const scale = { "src/scale.ts": "scale\n" };

  // Moved from one change to the other: the crewmate brings it in as the change's own work.
  it("goes with that work as its own, on none of that change's earlier versions", async () => {
    const { kind, project, first, now, axis } = scaled();
    const onBatch = project.pushed(await project.combine([axis]));
    const own = { ...files(kind, "now", true), ...scale };
    const head = project.commit("task-key", onBatch.head, own);
    const key = project.approved("task-key", head, { ...KEY, onBatch });
    const result = await project.combine([axis, key], { parents: [first, now] });
    expect(reasons(result)).toEqual([]);
    const { held, expected } = project.holds(result, true, scale);
    expect(held).toEqual(expected);
  });

  it.each([
    { on: "an earlier version that had taken it out already" },
    { on: "the newer version, written on top of the one that had it" },
  ])("goes with that work as its own, on $on", async ({ on }) => {
    const { kind, project, first, now: again } = scaled();
    const second = project.commit("on-top", first, files(kind, "now", false));
    const now = on.startsWith("the newer") ? second : again;
    const branch = now === second ? "on-top" : "task-axis";
    const axis = project.approved("task-axis", now, { branch });
    const onBatch = project.pushed(await project.combine([axis]));
    const own = { ...files(kind, "now", true), ...scale };
    const head = project.commit(
      "task-key",
      project.commit("task-key", second, own),
      own,
      onBatch.head,
    );
    const key = project.approved("task-key", head, { ...KEY, onBatch });
    const result = await project.combine([axis, key], { parents: [first, second, again] });
    expect(reasons(result)).toEqual([]);
    const { held, expected } = project.holds(result, true, scale);
    expect(held).toEqual(expected);
  });

  it("is left out as a held batch's fix too, with no rebuild on the batch asked for", async () => {
    const { kind, project, first, now, axis } = scaled();
    const held = project.pushed(await project.combine([axis]));
    for (const at of ["first", "now"] as const) {
      const own = project.commit("task-key", first, files(kind, "first", true));
      const onNow = project.commit("task-key", own, files(kind, at, true), now);
      const key = project.approved(
        "task-key",
        project.commit("task-key", onNow, files(kind, at, true), held.head),
        KEY,
      );
      const { leftOut } = await project.combine([axis, key], { parents: [first, now], held });
      const dropped = { version: first, files: ["src/scale.ts"] };
      const reason = LEFT_OUT_WORDS.parentDropped(dropped, now);
      expect(leftOut).toEqual(
        at === "now" ? [] : [{ change: { ...key, heldBase: held.head }, reason }],
      );
    }
  });

  // Every other approved change waits on the combine that reads it.
  it("is left out where a file it brings back is larger than one git call may print", async () => {
    const { kind, project } = scaled();
    const film = (frame: string) => ({
      ...files(kind, "now", false),
      "src/film.txt": frame.repeat(17 * 1024 * 1024),
    });
    const first = project.commit("task-axis", "origin/main", film("a"));
    const now = project.commit("task-axis", "origin/main", film("b"));
    const axis = project.approved("task-axis", now);
    const onBatch = project.pushed(await project.combine([axis]));
    const own = { ...film("a"), "src/key.ts": "key\n" };
    const key = project.approved("task-key", project.commit("task-key", first, own, onBatch.head), {
      ...KEY,
      onBatch,
    });
    const result = await project.combine([axis, key], { parents: [first, now] });
    const why = LEFT_OUT_WORDS.parentDropped({ version: first, files: ["src/film.txt"] }, now);
    expect(reasons(result)).toEqual([["task-key", why]]);
  });

  // Every other approved change waits on the combine that reads it.
  it("goes where it made a folder of a file both versions edited", async () => {
    const kind: Kind = KINDS["an edit it made another way"];
    const project = new Project(kind);
    const first = project.commit("task-axis", "origin/main", files(kind, "first", false));
    const now = project.commit("task-axis", "origin/main", files(kind, "now", false));
    const axis = project.approved("task-axis", now);
    const onBatch = project.pushed(await project.combine([axis]));
    const folder = { [UNITS]: null, [`${UNITS}/key.ts`]: "key\n" };
    const own = { ...files(kind, "now", true), ...folder };
    const head = project.commit("task-key", first, own, onBatch.head);
    const key = project.approved("task-key", head, { ...KEY, onBatch });
    const result = await project.combine([axis, key], { parents: [first, now] });
    expect(reasons(result)).toEqual([]);
    const { held, expected } = project.holds(result, true, folder);
    expect(held).toEqual(expected);
  });

  it("is read against each earlier version its branch holds", async () => {
    const { kind, project, first, now, axis } = scaled();
    const other = project.commit("other", "origin/main", {
      ...files(kind, "now", false),
      "src/ticks.ts": "ticks\n",
    });
    const onBatch = project.pushed(await project.combine([axis]));
    for (const { left, version, back } of [
      { left: scale, version: first, back: "src/scale.ts" },
      { left: { "src/ticks.ts": "ticks\n" }, version: other, back: "src/ticks.ts" },
    ]) {
      const own = { ...files(kind, "now", true), ...left };
      const both = project.commit(
        "task-key",
        project.commit("task-key", first, own, other),
        own,
        onBatch.head,
      );
      const key = project.approved("task-key", both, { ...KEY, onBatch });
      const result = await project.combine([axis, key], { parents: [first, other, now] });
      const why = LEFT_OUT_WORDS.parentDropped({ version, files: [back] }, now);
      expect(reasons(result)).toEqual([["task-key", why]]);
    }
  });

  // Each change writes its line of a list beside the others', so git reads their lines as one
  // clash, and only the lines themselves say whether the earlier version's is among them.
  it.each([
    { stands: "alone", earlier: ["axis();"], own: ["key();"], goes: true },
    { stands: "beside the earlier one too", earlier: ["axis();"], own: ["axis();", "key();"] },
    {
      stands: "beside the earlier one too, which the list has once anyway",
      earlier: ["draw();"],
      own: ["draw();", "key();"],
    },
    {
      stands: "alone, closed as the earlier one was",
      earlier: ["axis({", "});"],
      own: ["key({", "});"],
      goes: true,
    },
    {
      stands: "alone, with one more of a line both versions have",
      earlier: ["axis();", "save();"],
      approved: ['axis("m");', "save();"],
      own: ["key();", "save();"],
      goes: true,
    },
    {
      stands: "beside one the default branch had and only the newer version took out",
      main: ["save();"],
      earlier: ["axis();", "save();"],
      own: ["save();", "key();"],
      goes: true,
    },
  ])(
    "is read by its lines where its own stand among others' and the newer version reworded one, which $stands",
    async ({ main = [], earlier, approved = ['axis("m");'], own, goes = false }) => {
      const { kind, project } = scaled();
      const text = (...lines: string[]) =>
        `${["// charts", "draw();", "//", "//", "//", ...lines].join("\n")}\n`;
      const list = (...lines: string[]) => ({
        ...files(kind, "main", false),
        "src/list.ts": text(...lines),
      });
      project.commit("main", "origin/main", list(...main));
      const first = project.commit("task-axis", "origin/main", list(...earlier));
      const now = project.commit("task-axis", "origin/main", list(...approved));
      const axis = project.approved("task-axis", now);
      const onBatch = project.pushed(await project.combine([axis]));
      const titled = project.commit("task-title", onBatch.head, list("title();", ...approved));
      const title = project.approved("task-title", titled, { onBatch });
      const before = project.commit("task-key", first, list(...earlier, "key();"));
      const head = project.commit("task-key", before, list(...approved, ...own), onBatch.head);
      const key = project.approved("task-key", head, { ...KEY, onBatch });
      const result = await project.combine([axis, title, key], { parents: [first, now] });
      const why = LEFT_OUT_WORDS.parentDropped({ version: first, files: ["src/list.ts"] }, now);
      expect(reasons(result)).toEqual(goes ? [] : [["task-key", why]]);
      expect(project.holds(result, true).held["src/list.ts"]).toBe(
        text("title();", ...approved, ...(goes ? own : [])),
      );
    },
  );

  it("is told, by a practice of the line, which version to rebuild without", async () => {
    const { kind, project, first, now, axis } = scaled();
    const onBatch = project.pushed(await project.combine([axis]));
    const own = project.commit("task-key", first, files(kind, "first", true));
    const head = project.commit("task-key", own, files(kind, "first", true), onBatch.head);
    const key = project.approved("task-key", head, { ...KEY, onBatch });
    project.commit("main", "origin/main", files(kind, "now", false));
    const home = practiceAt(
      project.at,
      { line: [key] },
      [],
      (taskId) => (taskId === "task-axis" ? now : undefined),
      undefined,
      undefined,
      undefined,
      () => [first, now],
    );
    await home.run();
    const why = LEFT_OUT_WORDS.parentDropped({ version: first, files: ["src/scale.ts"] }, now);
    expect(home.told.map(({ taskId, reason }) => [taskId, reason])).toEqual([["task-key", why]]);
  });
});
