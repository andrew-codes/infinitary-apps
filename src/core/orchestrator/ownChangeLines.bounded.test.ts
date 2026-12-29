import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { copiesThere, THERE } from "../../../tests/helpers/copiesThere";
import { freshDatabase } from "../../../tests/helpers/database";
import { mergeApproval } from "../../../tests/helpers/mergeApproval";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { WorkingCopies } from "../helper/workingCopies";
import { appPathsFor } from "../paths";
import type { AppDatabase } from "../storage/db";
import type { MergeAuthorization, TaskRecord } from "../storage/taskRecords";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { git } from "../workspace/git";
import { seedProject } from "../workspace/seedProject";
import type { ApprovedVersion } from "../workspace/stackedBase";
import { WorkspaceService } from "../workspace/workspaceService";
import { ownChangeLines } from "./ownChangeLines";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// The slowest history chains real git for 11.4 s at its fastest (docs/test-cohorts/own-change-lines.md).
vi.setConfig({ testTimeout: 60_000 });

// Intent (INF-17151, the captain on a stacked change's merge card that showed +46,749 lines
// for its own 133: "so many lines??"; INF-17160, the same after the change took in newer main or
// was rebased): a merge card leaves out of a change's lines every version under it that a merge
// approval of another task in its project covers, standing or spent by its merge, or that the
// change's own record says it started on, by its own commits or replayed whole by a rebase, and
// the batch the change was rebuilt on. It counts the rest from the default branch as the change
// took it, so newer commits from there never count, and lines written to settle a clash do.
// Approved work whose merge the change took in is part of that branch, whatever it did to it since.
// Bounded check: every history below against every pair of states of the two versions under the
// change, read on this computer and on another one through its own working copy. A history where main
// holds the first version already has it merged, against every state of the second.

/** What each version adds, a power of two each, so a count names which of them it holds. */
const LINES = { first: 1, second: 2, own: 4, batch: 8, main: 16 } as const;

/** How a version under the change stands, and whether the change is counted from it. */
const STATES = {
  "approved at this version": true,
  "approved earlier and repaired to this version": true,
  "approved behind the task's approval of another pull request": true,
  "approved and merged": true,
  "not approved, named by the change's record as where it started": true,
  "pushed without an approval": false,
  "approval withdrawn": false,
  "approval ended by other work": false,
  "approval replaced by a newer card": false,
  "approved as an earlier version of the change itself": false,
  "approved in another project": false,
} as const;
type State = keyof typeof STATES;
const EVERY_STATE = Object.keys(STATES) as State[];

type History = {
  first: string;
  second: string;
  head: string;
  batches: string[];
  /** The change's head before a rebase gave its commits new ids, which the computer it is on held. */
  before?: string;
  landed?: Landed;
};
/** The commit a version's squash merge put on main, and main after it dropped the version's file. */
type Landed = { merge: string; main: string };
type Make = (
  /** Writes one part's lines on a commit, first merging another one in where named. */
  commit: (name: keyof typeof LINES, on: string, merging?: string) => Promise<string>,
  main: { old: string; now: string },
  /** Replays the commits after `from` up to `to` onto another one, as a rebase does. */
  rebase: (from: string, to: string, onto: string) => Promise<string>,
  /** Merges the first version into newer main as one commit, and drops its file there after. */
  land: (first: string) => Promise<Landed>,
) => Promise<History>;

/** Each history's commits, and the lines counted when neither, one or both versions are left out. */
const HISTORIES: Record<
  string,
  {
    make: Make;
    /** Absent, as `second` is, where main holds the first version: it is always left out there. */
    neither?: number;
    first: number;
    second?: number;
    both: number;
    /**
     * How newer main and the second version clash over the one-line README:
     * both write its line, settled as a third, so one more line is added and
     * one deleted; or one of them deletes the file the other edits, settled
     * by the deletion, which is the second version's to count or main's.
     */
    clash?: "one line" | "main deletes" | "second deletes";
  }
> = {
  "the change on the second version, on the first": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      return { first, second, head: await commit("own", second), batches: [] };
    },
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "neither version under the change": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      return { first, second, head: await commit("own", main.old), batches: [] };
    },
    neither: 4,
    first: 4,
    second: 4,
    both: 4,
  },
  "newer main taken in after both versions": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      return { first, second, head: await commit("own", second, main.now), batches: [] };
    },
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "newer main taken in between the versions": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first, main.now);
      return { first, second, head: await commit("own", second), batches: [] };
    },
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "both versions on the batch the change was rebuilt on": {
    make: async (commit, main) => {
      const batch = await commit("batch", main.old);
      const first = await commit("first", batch);
      const second = await commit("second", first);
      return { first, second, head: await commit("own", second), batches: [batch] };
    },
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "the batch the change was rebuilt on above both versions": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      const batch = await commit("batch", second);
      return { first, second, head: await commit("own", batch), batches: [batch] };
    },
    neither: 4,
    first: 4,
    second: 4,
    both: 4,
  },
  "the versions on separate lines, joined under the change": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", main.old);
      return { first, second, head: await commit("own", first, second), batches: [] };
    },
    neither: 7,
    first: 6,
    second: 5,
    both: 4,
  },
  "newer main taken in after both versions, clashing with the second": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      return { first, second, head: await commit("own", second, main.now), batches: [] };
    },
    clash: "one line",
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "newer main taken in after the batch and both versions": {
    make: async (commit, main) => {
      const batch = await commit("batch", main.old);
      const first = await commit("first", batch);
      const second = await commit("second", first);
      return { first, second, head: await commit("own", second, main.now), batches: [batch] };
    },
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "rebased onto newer main, both versions replayed": {
    make: async (commit, main, rebase) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      const before = await commit("own", second);
      const head = await rebase(main.old, before, main.now);
      return { first, second, head, batches: [], before };
    },
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "rebased onto newer main, clashing with the second version": {
    make: async (commit, main, rebase) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      const before = await commit("own", second);
      const head = await rebase(main.old, before, main.now);
      return { first, second, head, batches: [], before };
    },
    clash: "one line",
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "rebased onto the first version rebuilt on newer main, the second replayed": {
    make: async (commit, main, rebase) => {
      const earlier = await commit("first", main.old);
      const second = await commit("second", earlier);
      const before = await commit("own", second);
      const first = await rebase(main.old, earlier, main.now);
      const head = await rebase(earlier, before, first);
      return { first, second, head, batches: [], before };
    },
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "newer main taken in, which deleted a file the second version edited": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      return { first, second, head: await commit("own", second, main.now), batches: [] };
    },
    clash: "main deletes",
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "newer main taken in, which edited a file the second version deleted": {
    make: async (commit, main) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      return { first, second, head: await commit("own", second, main.now), batches: [] };
    },
    clash: "second deletes",
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "rebased onto newer main, which deleted a file the second version edited": {
    make: async (commit, main, rebase) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      const before = await commit("own", second);
      const head = await rebase(main.old, before, main.now);
      return { first, second, head, batches: [], before };
    },
    clash: "main deletes",
    neither: 7,
    first: 6,
    second: 4,
    both: 4,
  },
  "main taken in after it held the first version and dropped its file": {
    make: async (commit, main, _rebase, land) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      const landed = await land(first);
      return { first, second, head: await commit("own", second, landed.main), batches: [], landed };
    },
    first: 6,
    both: 4,
  },
  "rebased onto main after it held the first version and dropped its file": {
    make: async (commit, main, rebase, land) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      const before = await commit("own", second);
      const landed = await land(first);
      const head = await rebase(first, before, landed.main);
      return { first, second, head, batches: [], before, landed };
    },
    first: 6,
    both: 4,
  },
  "only the last commit of the second version replayed": {
    make: async (commit, main, rebase) => {
      const first = await commit("first", main.old);
      const second = await commit("second", first);
      const before = await commit("own", second);
      const head = await rebase(first, before, main.now);
      return { first, second, head, batches: [], before };
    },
    neither: 6,
    first: 6,
    second: 6,
    both: 6,
  },
};

/** The project where it lives with `make`'s history pushed, and this computer's clone of it. */
async function project({ make, clash }: (typeof HISTORIES)[string]) {
  const root = scratchDir("infinitary-own-lines-");
  const origin = join(root, "origin.git");
  const dir = join(root, "clone");
  await git(root, ["init", "--quiet", "--bare", "--initial-branch=main", origin]);
  await git(root, ["clone", "--quiet", origin, dir]);
  await git(dir, ["config", "user.name", "Crewmate"]);
  await git(dir, ["config", "user.email", "crew@localhost"]);
  const readme = join(dir, "README.md");
  /** What each side of the clash does to the README, and what settles it. */
  const clashes = (by: "main" | "second" | "settled") => {
    if (clash === "one line")
      writeFileSync(readme, `# totals, ${by === "settled" ? "main's and the second" : by}\n`);
    else if (by === "settled" || clash === `${by} deletes`) rmSync(readme, { force: true });
    else writeFileSync(readme, `# totals, ${by}\n`);
  };
  /** Runs a git command that may stop at the clash, and settles it. */
  const settling = async (args: string[], goOn?: string[]) => {
    const stopped = await git(dir, args).then(
      () => false,
      () => true,
    );
    expect(stopped).toBe(Boolean(clash));
    if (!stopped) return;
    clashes("settled");
    await git(dir, ["add", "--all"]);
    if (goOn) await git(dir, goOn);
  };
  let dropped: string | undefined;
  const commit: Parameters<Make>[0] = async (name, on, merging) => {
    await git(dir, ["checkout", "--quiet", "--detach", on]);
    if (merging) await settling(["merge", "--quiet", "--no-ff", "--no-commit", merging]);
    // Git keeps the file of a version under the change though main dropped it; its crewmate does not.
    if (merging && merging === dropped) rmSync(join(dir, "first.csv"));
    writeFileSync(join(dir, `${name}.csv`), `${name},total\n`.repeat(LINES[name]));
    if (clash && (name === "main" || name === "second")) clashes(name);
    await git(dir, ["add", "--all"]);
    await git(dir, ["commit", "--quiet", "-m", `feat(${name}): add its totals`]);
    return git(dir, ["rev-parse", "HEAD"]);
  };
  const rebase: Parameters<Make>[2] = async (from, to, onto) => {
    await git(dir, ["checkout", "--quiet", "--detach", to]);
    await settling(
      ["rebase", "--quiet", "--onto", onto, from],
      ["-c", "core.editor=true", "rebase", "--continue"],
    );
    return git(dir, ["rev-parse", "HEAD"]);
  };
  const land: Parameters<Make>[3] = async (first) => {
    await git(dir, ["checkout", "--quiet", "--detach", now]);
    await git(dir, ["merge", "--quiet", "--squash", first]);
    await git(dir, ["commit", "--quiet", "-m", "feat(first): add its totals"]);
    const merge = await git(dir, ["rev-parse", "HEAD"]);
    await git(dir, ["rm", "--quiet", "first.csv"]);
    await git(dir, ["commit", "--quiet", "-m", "fix(first): drop its totals"]);
    dropped = await git(dir, ["rev-parse", "HEAD"]);
    return { merge, main: dropped };
  };
  writeFileSync(readme, "# totals\n");
  await git(dir, ["add", "--all"]);
  await git(dir, ["commit", "--quiet", "-m", "chore: start the project"]);
  const old = await git(dir, ["rev-parse", "HEAD"]);
  const now = await commit("main", old);
  const history = await make(commit, { old, now }, rebase, land);
  await git(dir, ["push", "--quiet", "origin", `${history.landed?.main ?? now}:refs/heads/main`]);
  await git(dir, ["fetch", "--quiet", "origin"]);
  /** Pushes a head of the change, as its own computer does, and answers the branch. */
  const push = async (head: string) => {
    await git(dir, ["push", "--quiet", "--force", "origin", `${head}:refs/heads/inf/own`]);
    return "inf/own";
  };
  return { origin, dir, history, push };
}

/** The change's record in a project of its own, with the two versions under it in these states. */
function recorded(
  db: AppDatabase,
  tasks: TaskService,
  dir: string,
  history: History,
  states: { first: State; second: State },
): TaskRecord {
  const repoId = `${states.first}, ${states.second}`;
  const elsewhere = `beside ${repoId}`;
  const other = "0".repeat(40);
  const addProject = (id: string) =>
    seedProject(db, {
      id,
      name: id,
      path: join(dir, id),
      origin: `https://github.com/acme/${encodeURIComponent(id)}.git`,
      delivery: "queue-pr",
    });
  addProject(repoId);
  addProject(elsewhere);
  const change = `the change of ${repoId}`;
  // First: the work under it is approved and merged while the change is under way.
  seedTask(tasks, {
    id: change,
    title: "Add its own totals",
    status: "idle",
    repoId,
    repoDir: dir,
    branch: "inf/own",
    worktreeDir: join(dir, change),
  });
  const own: string[] = [];
  let builtOn: { task: string; branch: string; head: string } | undefined;
  for (const part of ["first", "second"] as const) {
    const state = states[part];
    const version = history[part];
    const id = `${part} of ${repoId}`;
    const project = state === "approved in another project" ? elsewhere : repoId;
    seedTask(tasks, {
      id,
      title: `Add the ${part} totals`,
      status: "idle",
      repoId: project,
      branch: `inf/${part}`,
      worktreeDir: join(dir, id),
    });
    const kept: Record<State, MergeAuthorization | undefined> = {
      "approved at this version": mergeApproval(project, [version]),
      "approved earlier and repaired to this version": mergeApproval(project, [other, version]),
      "approved behind the task's approval of another pull request": {
        ...mergeApproval(project, [other]),
        queued: [mergeApproval(project, [version])],
      },
      "approved and merged": {
        ...mergeApproval(project, [version], "consumed"),
        ...(history.landed && part === "first"
          ? { receipt: { head: version, sha: history.landed.merge, at: 2_500 } }
          : {}),
      },
      "not approved, named by the change's record as where it started": mergeApproval(
        project,
        [version],
        "revoked",
      ),
      "pushed without an approval": undefined,
      "approval withdrawn": mergeApproval(project, [version], "revoked"),
      "approval ended by other work": mergeApproval(project, [version], "invalidated"),
      "approval replaced by a newer card": mergeApproval(project, [version], "superseded"),
      "approved as an earlier version of the change itself": undefined,
      "approved in another project": mergeApproval(project, [version]),
    };
    const mergeAuthorization = kept[state];
    seedDelivery(tasks, id, {
      mode: "queue-pr",
      headSha: version,
      ...(mergeAuthorization ? { mergeAuthorization } : {}),
    });
    if (state === "approved and merged")
      tasks.close(id, { status: "done", reason: "merged", actor: "host" });
    if (state === "not approved, named by the change's record as where it started")
      builtOn = { task: id, branch: `inf/${part}`, head: version };
    if (state === "approved as an earlier version of the change itself") own.push(version);
  }
  if (builtOn) tasks.placement.setBuiltOn(change, builtOn);
  // Its own versions are recorded one after the other, as each push records its head.
  for (const [index, version] of own.entries())
    seedDelivery(tasks, change, {
      mode: "queue-pr",
      headSha: version,
      mergeAuthorization: mergeApproval(repoId, own.slice(0, index + 1) as [string, ...string[]]),
    });
  seedDelivery(tasks, change, { mode: "queue-pr", headSha: history.head });
  return tasks.get(change) as TaskRecord;
}

/** Asks git once per distinct question: the answers depend on nothing else here. */
function once<A extends unknown[], R>(ask: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  const answers = new Map<string, Promise<R>>();
  return (...args) => {
    const question = JSON.stringify(args);
    const answer = answers.get(question) ?? ask(...args);
    answers.set(question, answer);
    return answer;
  };
}

describe("a change's own lines, over every pair of states of the versions under it", () => {
  it.each(Object.entries(HISTORIES))("%s", async (_name, expected) => {
    const { origin, dir, history, push } = await project(expected);
    const real = new WorkspaceService(appPathsFor(scratchDir("infinitary-own-lines-home-")));
    const workspace = {
      commitsUnder: once(real.commitsUnder.bind(real)),
      changeLines: once(real.changeLines.bind(real)),
    };
    // The home's clone may lack the commits of a change on another computer, so none is read there.
    const refused = async () => {
      throw new Error("The home read its own clone for a change on another computer.");
    };
    const elsewhere = { commitsUnder: refused, changeLines: refused };
    const copies = new WorkingCopies(scratchDir("infinitary-own-lines-computer-"), { pool: false });
    const copy = await copies.prepare("t-own", { origin });
    // A computer's copy starts with the default branch alone; the change is made there, and a
    // rebase leaves the commits it replayed in the copy.
    for (const head of [history.before, history.head])
      if (head) await git(copy.dir, ["fetch", "--quiet", "origin", await push(head)]);
    const computer = copiesThere({ dataDir: scratchDir("infinitary-own-lines-data-"), copies });
    const readThere = once(
      (
        head?: string,
        builtOn?: string,
        batches?: readonly string[],
        from?: readonly ApprovedVersion[],
      ) =>
        computer.revision(
          THERE,
          "t-own",
          head,
          builtOn,
          batches,
          undefined,
          undefined,
          undefined,
          from,
        ),
    );
    const machines = {
      findsReplays: () => computer.findsReplays(THERE),
      revision: (
        _machine: string,
        _task: string,
        head?: string,
        builtOn?: string,
        batches?: readonly string[],
        _fresh?: boolean,
        _since?: string,
        from?: readonly ApprovedVersion[],
      ) => readThere(head, builtOn, batches, from),
    };
    const db = freshDatabase();
    const tasks = new TaskService({ db, strict: true });
    const wrong: string[] = [];
    let cases = 0;
    const check = async (states: { first: State; second: State }) => {
      const { first, second } = states;
      cases += 1;
      const record = recorded(db, tasks, dir, history, states);
      const kept = STATES[first]
        ? expected[STATES[second] ? "both" : "first"]
        : expected[STATES[second] ? "second" : "neither"];
      const lines = (kept ?? Number.NaN) + (expected.clash === "one line" ? 1 : 0);
      const gone =
        expected.clash === "one line" || (expected.clash === "second deletes" && !STATES[second])
          ? 1
          : 0;
      const read = { head: history.head, batchBases: history.batches };
      const here = await ownChangeLines({ tasks, workspace }, record, read);
      const reading = await machines.revision(
        "computer",
        record.id,
        history.head,
        tasks.graph.startedOn(record)?.head,
        history.batches,
      );
      const there = await ownChangeLines({ tasks, workspace: elsewhere, machines }, record, {
        ...read,
        there: { machine: "computer", reading },
      });
      for (const [where, count] of [
        ["here", here],
        ["there", there],
      ] as const)
        if (count?.added !== lines || count.deleted !== gone)
          wrong.push(
            `first ${first}; second ${second}: +${count?.added} −${count?.deleted} ${where}, not +${lines} −${gone}`,
          );
      if (here?.base !== there?.base)
        wrong.push(`first ${first}; second ${second}: the two computers count from two commits`);
    };
    // A record names one version it started on.
    const started = "not approved, named by the change's record as where it started";
    const merged = "approved and merged";
    for (const first of history.landed ? [merged as State] : EVERY_STATE)
      await Promise.all(
        EVERY_STATE.filter((second) => first !== second || first !== started).map((second) =>
          check({ first, second }),
        ),
      );
    expect(cases).toBe(history.landed ? 11 : 120);
    expect(wrong).toEqual([]);
  });
});
