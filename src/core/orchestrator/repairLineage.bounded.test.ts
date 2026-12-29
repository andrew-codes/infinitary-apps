import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type BatchMember, type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { keptBatchVersions, withBatchVersions } from "../batches/branchVersions";
import { builtOnBatch, combined, enqueue, merged, release, reopened } from "../batches/line";
import { openInMemoryDatabase } from "../storage/db";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { seedProject } from "../workspace/seedProject";
import { approvedBaseCandidates, stackedOnVersions } from "./baseFollow";
import { lineageFacts } from "./checkChangeTool";
import { declareMergeRepair } from "./mergeAuthorization";

/**
 * The rule (docs/delivery-rigor.md, "Repairs"): a repair declared `none`
 * is accepted only when every path the repaired change touches, read from
 * the base it sits on, lies inside the approved version's own paths, read
 * from the version the approved head was built on - the default branch, a
 * batch or practice version it was told to rebuild on, a version the open
 * batch's branch carried, the part it was built on, or a version of another
 * task it was moved onto whose work goes in on an approval of its own
 * (INF-17265's goal) - and every approved path is still there, unless the
 * declaration names the path. A pure rebuild onto a newer base is therefore
 * accepted with no path named, whatever the approved version sat on, even once
 * the batch it sat on was combined again (INF-17016: a rebuild of a change
 * approved on a held batch's early run was read from the default branch and
 * counted the batch's 703 paths). Any other work under the approved head goes
 * in with it, so its paths count as the approved version's own. While the batch
 * is open, a version that carried the change itself is not that base even once
 * the change left the batch, since its own files are already in it (the
 * independent review of INF-17016). Both hold once the batch has ended, by a
 * merge, a close, a stop or a move to another branch, except that a version of
 * the change that merged with the batch hides nothing, its files being on the
 * default branch (INF-17264). The default branch's own commits are never the
 * approved version's work, also where the new base is older than the one it
 * sat on (INF-18540: a repair onto a merged version counted 1,836 files the
 * default branch had changed since).
 *
 * A bounded check: every approved base below, by every new base, by every
 * repair, by every set of declared paths from the seven a case can touch, runs
 * the host's own path from the record to the verdict - the record's writer
 * (`withBatchVersions`, `keptBatchVersions` alone while the batch is open) from
 * the record as it stood at approval to the record once its batch was combined
 * again or ended, `approvedBaseCandidates` and `stackedOnVersions` over the
 * task and batch records, `lineageFacts` over real git and
 * `declareMergeRepair`. The expected verdict is worked out from the files each
 * case's commits wrote, never from the code's own reading.
 */

// Integration budget (docs/test-cohorts.md): real git, one lineage read per
// case and 18 cases to a test, one test per approved base.
vi.setConfig({ testTimeout: 55_000, hookTimeout: 55_000 });

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { stdio: "pipe" })
    .toString()
    .trim();

function commit(repo: string, file: string, text: string): string {
  writeFileSync(join(repo, file), text);
  run(repo, "add", file);
  run(repo, "commit", "-m", `chore: write ${file}`);
  return run(repo, "rev-parse", "HEAD");
}

/** The approved change's own files: two commits, one file each. */
const OWN = ["own.ts", "own2.ts"];
/** Every path a case's commits can touch outside the default branch's start. */
const PATHS = ["own.ts", "own2.ts", "extra.md", "other.ts", "batch.ts", "fix.ts", "part.ts"];

/**
 * Where the approved head was built:
 * - main: on the default branch, with no record naming a base.
 * - newer-main: on the default branch once it moved on, which each new base
 *   but the default branch's own was built before.
 * - batch: on a held batch's version the crewmate was told to rebuild on.
 * - stale: on the same batch version, with records that also name a stray
 *   version it never sat on and the open batch carrying the change's own
 *   first commit, which an approved head built on it holds.
 * - part: on another task's approved version it was built on.
 * - fix: a held batch's fix, built on the held version, sitting in the open
 *   batch beside the changes it repairs.
 * - earlier: on the open batch's version while it held, which marks nothing in
 *   line, before the batch was combined again on the newer default branch.
 * - run: on a held batch's early run (the held change combined again with its
 *   fix), after the crewmate was told to rebuild on the held version, before
 *   the batch dropped the run and was combined again - INF-16779's 99c6c36.
 * - left: on the open batch's version that carried the change's own first commit,
 *   approved again there, which took the change out of that batch before it was
 *   combined again.
 *
 * On a version of another task that no record of the change names:
 * - moved: approved, on a batch version only that task was told to rebuild
 *   on, as INF-17102's change was.
 * - merged: pushed with no approval; a later version was approved and merged.
 * - unapproved: of a task still at work that never had an approval.
 * - dropped: approved, of a task that closed without its work merging.
 * - carrying: approved, itself built on the change's own first version.
 */
const BASES = [
  "main",
  "newer-main",
  "batch",
  "stale",
  "part",
  "fix",
  "earlier",
  "run",
  "left",
  "moved",
  "merged",
  "unapproved",
  "dropped",
  "carrying",
] as const;
/**
 * Where the approved head was built, on a batch that has ended since, no tell
 * having named the version to its crewmate:
 * - batch-merged: on the version that merged, whose change the merge wrote to the
 *   default branch as a new commit.
 * - batch-closed: on a held batch's early run, before its pull request was closed
 *   unmerged and its changes formed the next batch.
 * - batch-stopped: on the open batch's version while it held, before the batch was
 *   combined again and then stopped.
 * - batch-moved: on the version whose changes were combined again on another branch.
 * - closed-left: on the open batch's version that carried the change's own first
 *   commit, as `left` above, before the batch closed unmerged.
 * - merged-own: on the version that merged carrying the change's own earlier
 *   version, a file the approved one does not touch.
 */
const ENDED = [
  "batch-merged",
  "batch-closed",
  "batch-stopped",
  "batch-moved",
  "closed-left",
  "merged-own",
] as const;
type Base = (typeof BASES | typeof ENDED)[number];
const isEnded = (base: Base): base is (typeof ENDED)[number] =>
  (ENDED as readonly Base[]).includes(base);
/**
 * The approved change's paths: its own files and the other work that goes in
 * with it - another task's file where that work has no approval of its own, and
 * the batch's where the version it was built on carried the change itself.
 */
const APPROVED: Record<Base, readonly string[]> = {
  main: OWN,
  "newer-main": OWN,
  batch: OWN,
  stale: OWN,
  part: OWN,
  fix: OWN,
  earlier: OWN,
  run: OWN,
  left: [...OWN, "batch.ts"],
  moved: OWN,
  merged: OWN,
  unapproved: [...OWN, "part.ts"],
  dropped: [...OWN, "part.ts"],
  carrying: [...OWN, "part.ts"],
  "batch-merged": OWN,
  "batch-closed": OWN,
  "batch-stopped": OWN,
  "batch-moved": OWN,
  "closed-left": [...OWN, "batch.ts"],
  "merged-own": OWN,
};
/**
 * Where the repaired change sits: the newer default branch, a batch formed
 * again on it carrying the same other change and one more, a newer part. Once
 * the batch merged, the default branch carries its changes and each of the
 * others is built on that.
 */
const NEW_BASES = ["main", "batch", "part"] as const;
/** What the repair did on the new base, and the files that leaves the repaired change touching. */
const REPAIRS = {
  replay: ["own.ts", "own2.ts"],
  extra: ["own.ts", "own2.ts", "extra.md"],
  drop: ["own2.ts"],
  "touch-other": ["own.ts", "own2.ts", "other.ts"],
  "touch-part": ["own.ts", "own2.ts", "part.ts"],
  "edit-own": ["own.ts", "own2.ts"],
} as const;
type Repair = keyof typeof REPAIRS;

function project() {
  const repo = scratchDir("infinitary-repair-lineage-");
  run(repo, "init", "--initial-branch=main");
  run(repo, "config", "user.name", "Ada Crew");
  run(repo, "config", "user.email", "ada@example.com");
  commit(repo, "readme.md", "meter\n");
  const start = commit(repo, "other.ts", "export const other = 1;\n");
  const at = (from: string, ...files: string[]) => {
    run(repo, "checkout", "--detach", from);
    let head = from;
    for (const file of files) head = commit(repo, file, `// ${file} at ${from.slice(0, 7)}\n`);
    return head;
  };
  const batch = at(start, "batch.ts");
  const fix = at(batch, "fix.ts");
  // An early run combines the held change again from the base, then the fix's own
  // difference, so it does not build on the held version.
  run(repo, "checkout", "--detach", start);
  commit(repo, "batch.ts", "// batch.ts combined again for its early run\n");
  const early = commit(repo, "fix.ts", `// fix.ts at ${batch.slice(0, 7)}\n`);
  // The batch once its fix joined it: the fix's own files in one commit of the batch's.
  run(repo, "checkout", "--detach", batch);
  for (const file of OWN) writeFileSync(join(repo, file), `// ${file} at ${batch.slice(0, 7)}\n`);
  run(repo, "add", ...OWN);
  run(repo, "commit", "-m", "fix: repair the held batch");
  const joined = run(repo, "rev-parse", "HEAD");
  const part = at(start, "part.ts");
  const partOnBatch = at(batch, "part.ts");
  const partLater = at(part, "part.ts");
  const stray = at(start, "stray.ts");
  const newMain = at(start, "license.md");
  const newBases = {
    main: newMain,
    batch: at(newMain, "batch.ts", "batch2.ts"),
    part: at(newMain, "part.ts"),
  };
  // Versions built before the default branch moved on, as another task's merged one may be.
  const olderBases = { main: newMain, batch: at(batch, "batch2.ts"), part };
  // A rebase merge writes each of the batch's commits again on the default branch.
  const landed = (...commits: string[]) => {
    run(repo, "checkout", "--detach", newMain);
    run(repo, "cherry-pick", ...commits);
    const main = run(repo, "rev-parse", "HEAD");
    return { main, batch: at(main, "batch2.ts"), part: at(main, "part.ts") };
  };
  const withOwn = at(batch, "own0.ts");
  const mergedBases = { "batch-merged": landed(batch), "merged-own": landed(batch, withOwn) };
  const ownOn = (base: string) => {
    const first = at(base, "own.ts");
    return { first, head: at(first, "own2.ts") };
  };
  // Bases that differ only in what the record says share one approved change, so each of its
  // repairs is made once (`repaired`).
  const onBatch = ownOn(batch);
  const onEarly = ownOn(early);
  const onLeft = ownOn(at(start, "batch.ts"));
  const onPart = ownOn(part);
  const first = at(start, "own.ts");
  const partOnOwn = at(first, "part.ts");
  const own: Record<Base, { first: string; head: string }> = {
    main: ownOn(start),
    "newer-main": ownOn(newMain),
    batch: onBatch,
    stale: onBatch,
    part: onPart,
    fix: onBatch,
    earlier: onBatch,
    run: onEarly,
    left: onLeft,
    moved: ownOn(partOnBatch),
    merged: onPart,
    unapproved: onPart,
    dropped: onPart,
    carrying: { first, head: at(partOnOwn, "own2.ts") },
    "batch-merged": onBatch,
    "batch-closed": onEarly,
    "batch-stopped": onBatch,
    "batch-moved": onBatch,
    "closed-left": onLeft,
    "merged-own": ownOn(withOwn),
  };
  return {
    repo,
    start,
    batch,
    fix,
    early,
    joined,
    part,
    partOnBatch,
    partLater,
    partOnOwn,
    stray,
    newMain,
    newBases,
    olderBases,
    mergedBases,
    withOwn,
    own,
    repairs: new Map<string, string>(),
  };
}

type Project = ReturnType<typeof project>;

function repaired(
  facts: Project,
  approved: { first: string; head: string },
  onto: string,
  repair: Repair,
) {
  const { repo, repairs } = facts;
  const key = `${approved.head} ${onto} ${repair}`;
  const made = repairs.get(key);
  if (made) return made;
  run(repo, "checkout", "--detach", onto);
  if (repair !== "drop") run(repo, "cherry-pick", approved.first);
  run(repo, "cherry-pick", approved.head);
  if (repair === "extra") commit(repo, "extra.md", "notes\n");
  if (repair === "touch-other") commit(repo, "other.ts", "export const other = 2;\n");
  if (repair === "touch-part") commit(repo, "part.ts", "// part.ts by the repair\n");
  if (repair === "edit-own") commit(repo, "own.ts", "export const own = 2;\n");
  const head = run(repo, "rev-parse", "HEAD");
  repairs.set(key, head);
  return head;
}

const member = (taskId: string, head: string, commit = head) => ({
  taskId,
  title: taskId,
  body: "",
  at: 2,
  branch: `inf/${taskId}`,
  head,
  commit,
});

/**
 * The held batch as it stood when `own` was approved on it, with the early run
 * its fix's crewmate started. For `run`, `own`'s crewmate had been told to
 * rebuild on the held version.
 */
function heldBatch(facts: Project, base: "earlier" | "run" | "batch-closed"): BatchRecord {
  const { repo, batch, early, fix } = facts;
  const other = [{ taskId: "other", head: batch }];
  const branch = "infinitary/batch";
  const trial = {
    task: "repair",
    version: fix,
    head: early,
    base: facts.start,
    members: [
      member("other", batch, run(repo, "rev-parse", `${early}~1`)),
      member("repair", fix, early),
    ],
    at: 4,
  };
  return {
    ...EMPTY_BATCH_RECORD,
    open: {
      head: batch,
      base: facts.start,
      branch,
      since: 2,
      members: [member("other", batch)],
      hold: { at: 3, head: batch, reason: "checks", checks: ["Code checks"] },
    },
    repairSet: {
      held: [batch],
      members: other,
      sentBack: [],
      fixes: [{ taskId: "repair", base: batch, ...(base === "earlier" ? {} : { trial }) }],
    },
    ...(base === "run"
      ? {
          rebuilds: [
            { taskId: "own", head: "a".repeat(40), on: batch, branch, members: other, at: 1 },
          ],
        }
      : {}),
  };
}

/**
 * The record once the batch `own` was approved on, while it held, was combined
 * again on the newer default branch with one more change and `own`'s crewmate
 * was told to rebuild on it, saved over the record as it stood at approval,
 * as every write is. For `run`, its crewmate had been told to rebuild on the
 * held version and built on the early run instead, which the combine dropped.
 */
function combinedAgain(facts: Project, base: "earlier" | "run"): BatchRecord {
  const { repo, batch } = facts;
  const other = [{ taskId: "other", head: batch }];
  const branch = "infinitary/batch";
  const held = heldBatch(facts, base);
  const formed = facts.newBases.batch;
  const again: BatchRecord = {
    ...EMPTY_BATCH_RECORD,
    open: {
      head: formed,
      base: facts.newMain,
      branch,
      since: 2,
      members: [
        member("other", batch, run(repo, "rev-parse", `${formed}~1`)),
        member("other2", formed),
      ],
    },
    rebuilds: [
      {
        taskId: "own",
        head: facts.own[base].head,
        on: formed,
        branch,
        members: [...other, { taskId: "other2", head: formed }],
        at: 5,
        ...(base === "run" ? { earlier: [{ on: batch, members: other }] } : {}),
      },
    ],
  };
  return keptBatchVersions(held, again);
}

/**
 * The record once `own`, a member of the open batch at an earlier version of its own, was
 * approved again at a version built on that batch's, and the batch was combined again without
 * it: each write goes through the record's writer, and the line's mark is the app's own.
 */
function leftItsBatch(facts: Project, base: "left" | "closed-left"): BatchRecord {
  const { batch, newBases } = facts;
  const { first: carried, head } = facts.own[base];
  const open = {
    head: carried,
    base: facts.start,
    branch: "infinitary/batch",
    since: 2,
    members: [member("other", batch), member("own", facts.own.main.first, carried)],
  };
  const formed: BatchRecord = { ...EMPTY_BATCH_RECORD, open };
  const { commit: _commit, ...approved } = member("own", head);
  const again = keptBatchVersions(formed, enqueue(formed, approved));
  const onBatch = builtOnBatch(again, "own", carried);
  const marked: BatchRecord = {
    ...again,
    line: again.line.map((entry) => ({ ...entry, ...(onBatch ? { onBatch } : {}) })),
  };
  return keptBatchVersions(again, {
    ...marked,
    open: {
      ...open,
      head: newBases.batch,
      base: facts.newMain,
      members: [member("other", batch), member("other2", newBases.batch)],
    },
  });
}

/**
 * The record once the batch `own` was approved on ended, through the app's own
 * step for that end and the record's writer.
 */
function endedBatch(facts: Project, base: (typeof ENDED)[number]): BatchRecord {
  const { batch, newBases, withOwn } = facts;
  const at = 10;
  const other = member("other", batch);
  const open = {
    head: batch,
    base: facts.start,
    branch: "infinitary/batch",
    since: 2,
    number: 31,
    members: [other],
  };
  /**
   * The next batch, on a branch of its own and with `own` still in line, through the app's own
   * steps for a combine, saved over the record the end left.
   */
  const next = (record: BatchRecord): BatchRecord =>
    withBatchVersions(
      record,
      combined(
        release(record),
        {
          head: newBases.batch,
          base: facts.newMain,
          members: [other, member("other2", newBases.batch)],
          leftOut: [],
        },
        { branch: "infinitary/next", at: at + 1 },
      ),
      at + 1,
    );
  const closed = (record: BatchRecord, stopped?: true) =>
    withBatchVersions(record, reopened(record, at, stopped), at);
  const merge = (members: BatchMember[], head: string) => {
    const formed: BatchRecord = { ...EMPTY_BATCH_RECORD, open: { ...open, head, members } };
    return withBatchVersions(formed, merged(formed, new Map(), at), at);
  };
  switch (base) {
    case "batch-merged":
      return merge([other], batch);
    case "merged-own":
      return merge([other, member("own", withOwn)], withOwn);
    case "batch-closed":
      return next(closed(heldBatch(facts, base)));
    case "batch-stopped":
      return closed(combinedAgain(facts, "earlier"), true);
    case "batch-moved":
      return next({ ...EMPTY_BATCH_RECORD, open });
    case "closed-left":
      return next(closed(leftItsBatch(facts, base)));
  }
}

/** The batch record each approved base leaves for the task `own`. */
function batchRecord(facts: Project, base: Base): BatchRecord {
  const other = [{ taskId: "other", head: facts.batch }];
  if (base === "earlier" || base === "run") return combinedAgain(facts, base);
  if (base === "left") return leftItsBatch(facts, base);
  if (base === "moved") {
    return {
      ...EMPTY_BATCH_RECORD,
      rebuilds: [
        {
          taskId: "part",
          head: "a".repeat(40),
          on: facts.batch,
          branch: "infinitary/batch",
          members: other,
          at: 1,
        },
      ],
    };
  }
  if (base === "batch") {
    return {
      ...EMPTY_BATCH_RECORD,
      rebuilds: [
        {
          taskId: "own",
          head: "a".repeat(40),
          on: facts.batch,
          branch: "infinitary/batch",
          members: other,
          at: 1,
        },
      ],
    };
  }
  if (isEnded(base)) return endedBatch(facts, base);
  if (base === "stale") {
    const carrying = [{ taskId: "own", head: facts.own.stale.first }, ...other];
    return {
      ...EMPTY_BATCH_RECORD,
      rebuilds: [
        {
          taskId: "own",
          head: "a".repeat(40),
          on: facts.own.stale.first,
          branch: "infinitary/batch",
          members: carrying,
          at: 2,
          earlier: [
            { on: facts.stray, members: [{ taskId: "stray", head: facts.stray }] },
            { on: facts.batch, members: other },
          ],
        },
      ],
      open: {
        head: facts.own.stale.first,
        base: facts.start,
        branch: "infinitary/batch",
        since: 2,
        members: carrying.map((member) => ({
          taskId: member.taskId,
          title: member.taskId,
          body: "",
          at: 2,
          branch: `inf/${member.taskId}`,
          head: member.head,
          commit: member.head,
        })),
      },
    };
  }
  if (base === "fix") {
    return {
      ...EMPTY_BATCH_RECORD,
      open: {
        head: facts.joined,
        base: facts.start,
        branch: "infinitary/batch",
        since: 2,
        members: [
          member("other", facts.batch),
          { ...member("own", facts.own.fix.head, facts.joined), fix: true, heldBase: facts.batch },
        ],
      },
    };
  }
  return EMPTY_BATCH_RECORD;
}

/** The other task's pushed versions, each with the approval it had, as its deliveries record them. */
function recordPart(tasks: TaskService, facts: Project, base: Base): void {
  const pushed = (head: string, approved: boolean) =>
    seedDelivery(tasks, "part", {
      mode: "direct-pr",
      headSha: head,
      ...(approved ? { mergeAuthorization: authorization(head, "part") } : {}),
    });
  if (base === "moved") pushed(facts.partOnBatch, true);
  if (base === "merged") {
    pushed(facts.part, false);
    pushed(facts.partLater, true);
    tasks.close("part", { status: "done", reason: "merged", actor: "host" });
  }
  if (base === "unapproved") pushed(facts.part, false);
  if (base === "dropped") {
    pushed(facts.part, true);
    tasks.close("part", { status: "dropped", reason: "discarded", actor: "captain" });
  }
  if (base === "carrying") {
    seedDelivery(tasks, "own", { mode: "direct-pr", headSha: facts.own.carrying.first });
    pushed(facts.partOnOwn, true);
  }
}

function authorization(approvedHead: string, task = "own"): MergeAuthorization {
  return {
    version: 1,
    id: `approval-${task}`,
    generation: 1,
    issuer: "captain",
    at: 1,
    card: { id: "merge-card", offerId: "offer-1", actionId: "merge" },
    target: {
      repoId: "r1",
      host: "github.com",
      owner: "example",
      name: "meter",
      branch: `inf/${task}`,
      delivery: "direct-pr",
      method: "squash",
    },
    approvedHead,
    proceedWithOpen: false,
    status: "standing",
    lineage: [],
  };
}

function subsets(paths: readonly string[]): string[][] {
  return Array.from({ length: 2 ** paths.length }, (_, mask) =>
    paths.filter((_, index) => mask & (1 << index)),
  );
}

let facts: Project;
beforeAll(() => {
  facts = project();
});

describe.each<[string, readonly Base[]]>([
  ["the default branch, another task's version or an open batch", BASES],
  ["a batch that has since ended", ENDED],
])("a repair declared none, read from the approved version's own base on %s", (_where, bases) => {
  it.each(bases)(
    "is accepted exactly when every path the two changes do not share is declared, in every bounded case: %s",
    async (base) => {
      const declarations = subsets(PATHS);
      const wrong: string[] = [];
      let accepted = 0;
      let cases = 0;
      const db = openInMemoryDatabase();
      const tasks = new TaskService({ db, now: () => 1_000, strict: true });
      seedProject(db, {
        id: "r1",
        name: "meter",
        path: facts.repo,
        origin: "https://github.com/example/meter.git",
        delivery: "direct-pr",
      });
      const part = seedTask(tasks, {
        id: "part",
        title: "Add the part",
        status: "completed",
        repoDir: facts.repo,
        repoId: "r1",
        branch: "inf/part",
      });
      const own = seedTask(tasks, {
        id: "own",
        title: "Add the own change",
        status: "completed",
        repoDir: facts.repo,
        repoId: "r1",
        branch: "inf/own",
        ...(base === "part"
          ? {
              shape: {
                kind: "implement",
                built_on: { task: part.key, branch: "inf/part", head: facts.part },
              },
            }
          : {}),
      });
      recordPart(tasks, facts, base);
      const record = batchRecord(facts, base);
      const builtOn = approvedBaseCandidates(tasks, own, {
        get: () => ({ batch: record }),
      });
      const approved = facts.own[base];
      const newBases =
        base === "batch-merged" || base === "merged-own"
          ? facts.mergedBases[base]
          : base === "newer-main"
            ? facts.olderBases
            : facts.newBases;
      const swept = NEW_BASES.flatMap((newBase) =>
        (Object.keys(REPAIRS) as Repair[]).map((repair) => ({
          newBase,
          repair,
          // One working tree makes each repaired version, so they are made in turn.
          toHead: repaired(facts, approved, newBases[newBase], repair),
        })),
      );
      const reads = await Promise.all(
        swept.map(async ({ newBase, toHead }) =>
          lineageFacts(facts.repo, {
            approvedHead: approved.head,
            fromHead: approved.head,
            toHead,
            newBase: newBases[newBase],
            ...(builtOn.length ? { builtOn } : {}),
            stackedOn: await stackedOnVersions(
              tasks,
              own,
              facts.repo,
              approved.head,
              newBases[newBase],
            ),
            workBranch: newBases.main,
          }),
        ),
      );
      for (const [index, { newBase, repair, toHead }] of swept.entries()) {
        const read = reads[index];
        if (!read) throw new Error("every repaired version was read");
        cases++;
        const touched: readonly string[] = REPAIRS[repair];
        const differ = [
          ...touched.filter((path) => !APPROVED[base].includes(path)),
          ...APPROVED[base].filter((path) => !touched.includes(path)),
        ];
        for (const declared of declarations) {
          seedDelivery(tasks, own.id, { mergeAuthorization: authorization(approved.head) });
          const answer = declareMergeRepair(
            tasks,
            own.id,
            {
              fromHead: approved.head,
              toHead,
              newBase: newBases[newBase],
              impact: "none",
              changedPaths: declared,
              evidence: "rebuilt the change on the newer base",
              validation: "the unit tests",
            },
            read,
            2_000,
          );
          const expected = differ.every((path) => declared.includes(path));
          const got = answer.text.startsWith("Repair accepted");
          if (got) accepted++;
          if (got !== expected) {
            wrong.push(
              `${newBase} new base, ${repair}, declared [${declared.join(", ")}]: expected ${expected ? "accepted" : "refused"}, got ${answer.text}`,
            );
          }
        }
      }
      expect(cases).toBe(NEW_BASES.length * Object.keys(REPAIRS).length);
      // The good outcome happens: every pure replay and own-file edit, declared with no path, among them.
      expect(accepted).toBeGreaterThan(0);
      expect(wrong.slice(0, 5)).toEqual([]);
    },
  );
});
