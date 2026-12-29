import { EMPTY_BATCH_RECORD } from "@shared/batches";
import type { MergeReview } from "@shared/mergeReview";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type BatchHostForge, standInGit } from "../../../tests/helpers/batchHost";
import { AT, type Host, host, run, write } from "../../../tests/helpers/combineHost";
import {
  approvalOf,
  branchOf,
  type Change,
  EXPORT,
  home,
  LEGEND,
  PARSER,
  REPO,
} from "../../../tests/helpers/ownBatchesHome";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { combine, LEFT_OUT_WORDS } from "../batches/combine";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import type { TaskService } from "../tasks/taskService";
import { unnamedBase } from "./baseFollow";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts.md): real git, up to 40 lines and batches to a test.
vi.setConfig({ testTimeout: 190_000, hookTimeout: 60_000 });

/**
 * Intent: INF-18663's goal: "A change whose crewmate moved its branch onto another task's approved
 * version goes into a batch as its own difference from that version, or waits behind that task, even
 * though the change's record names no base." INF-17917 was combined whole, with INF-16041's commits,
 * and left out as clashing with the commit that had merged them.
 *
 * As one rule: a change whose record names no base, on a branch that holds a version of another
 * task's change that merges into the same branch on an approval of its own, never goes into a batch
 * with that task's work, with two exceptions docs/forge.md names: a branch that holds two tasks'
 * versions on separate lines, and one on the version of a task whose merge leaves it open. It goes
 * as its own difference from that version once the version is merged or ahead of it in the batch,
 * waits in line while that task is open without that, and is left out, as one whose record names
 * that task is, when that task's version there or merged is another one or that task closed
 * unmerged while the change waited. Work with no approval of its own, that goes into another branch,
 * or whose task had closed unmerged before goes in with the change that holds it (INF-17265's rule
 * for a repair), unless an accepted repair moved the change onto it: that repair's paths are read
 * from there, so the change's approval never covered the work under it. A pull request a task only
 * reviewed is no change of that task's. An approval given or ended while the change waits, or ended
 * in a formed batch, counts too: INF-18671, which lets such a repair be accepted, reads the other
 * task's approval only then and leaves what ends later to this rule. What the default branch made
 * of its own lines since is never undone, whichever of its commits the branch took in.
 *
 * Bounded check: every branch start below, for every state of the other task, for a change that
 * joins the line now and for one an earlier build saved there, through the app's own wiring, task
 * record, line and combine over real git. The host's pull request is a stand-in.
 */

/** The other task's versions, what a batch that settled it with another change merged, and what the default branch made of the same line later. */
const FIRST = "export const parse = (text: string) => new Date(text.concat('Z'));\n";
const APPROVED = "export const parse = (text: string) => new Date(text + 'Z');\n";
const SETTLED = "export const parse = (text: string) => new Date(text.trim() + 'Z');\n";
const LATER = "export const parse = (text: string) => zoned(text);\n";
const NOW = "export const parse = (text: string) => zoned(text.trim());\n";

/** The version a change was approved at before a repair moved it; only its approval names it. */
const BEFORE_THE_MOVE = "5".repeat(40);

const STARTS = [
  "the default branch",
  "the approved version",
  "the approved version, brought up to date by a merge of the default branch",
  "an earlier pushed version",
  "an earlier pushed version, with the approved version merged in",
  "an earlier pushed version, brought up to date by a merge of the default branch",
  "a third task's version, built on the approved version",
] as const;
type Start = (typeof STARTS)[number];

const STATES = [
  "approved and in line ahead of it",
  "approved and in line after it",
  "approved and out of the line",
  "approved while the change waited, out of the line",
  "approved and out of the line, with the third task's request stacked on its branch",
  "approved as the outside pull request its task reviewed, out of the line",
  "approved for another branch",
  "approved for another branch, and a repair moved the change onto it",
  "its approval ended",
  "its approval ended while the change waited",
  "its approval ended once the batch had formed",
  "merged",
  "merged, with a receipt that names no commit",
  "merged, with the third task's request still stacked on its branch",
  "closed unmerged before",
  "closed unmerged after a repair moved the change onto it, before the change was in line",
  "closed unmerged while the change waited",
  "never approved",
  "never approved, and a repair moved the change onto it",
  "only a pull request its task reviewed, and a repair moved the change onto it",
] as const;
type State = (typeof STATES)[number];

/** What the rule makes of the other task's work under a change, in each state. */
const BECOMES: Record<
  State,
  "ahead of it" | "waited for" | "merged" | "dropped since" | "part of the change"
> = {
  "approved and in line ahead of it": "ahead of it",
  "approved and in line after it": "ahead of it",
  "approved and out of the line": "waited for",
  "approved while the change waited, out of the line": "waited for",
  "approved and out of the line, with the third task's request stacked on its branch": "waited for",
  "approved as the outside pull request its task reviewed, out of the line": "waited for",
  "approved for another branch": "part of the change",
  "approved for another branch, and a repair moved the change onto it": "waited for",
  "its approval ended": "waited for",
  "its approval ended while the change waited": "waited for",
  "its approval ended once the batch had formed": "waited for",
  merged: "merged",
  "merged, with a receipt that names no commit": "merged",
  "merged, with the third task's request still stacked on its branch": "merged",
  "closed unmerged before": "part of the change",
  "closed unmerged after a repair moved the change onto it, before the change was in line":
    "dropped since",
  "closed unmerged while the change waited": "dropped since",
  "never approved": "part of the change",
  "never approved, and a repair moved the change onto it": "waited for",
  "only a pull request its task reviewed, and a repair moved the change onto it":
    "part of the change",
};

/** A change that joins the line now, and one an earlier build saved there with no base. */
const JOINED = ["now", "saved by an earlier build"] as const;

type Project = {
  at: Host;
  /** The other task's versions: pushed first, then approved. */
  first: string;
  approved: string;
  /** The third task's approved version, on the other task's. */
  third: string;
  landed: string;
  /** The default branch as a branch brought up to date with it holds it. */
  later: string;
  heads: Record<Start, string>;
};

const slug = (start: Start) => `fm/task-${LEGEND.id}-${STARTS.indexOf(start)}`;

/** A line of the default branch's own that a branch brought up to date with it took in. */
const ROWS = {
  start: "export const rows = ['date', 'total'];\n",
  takenIn: "export const rows = ['date', 'zone'];\n",
  changedAgain: "export const rows = ['date', 'zone', 'sum'];\n",
};

/**
 * The project where it lives, with the other task's work merged as `landing` and its line changed
 * since unless `untouched`, or not merged. Since a branch took it in, the default branch changed a line of its own
 * again in the one and took it out again in the other.
 */
function project(landing?: string, untouched?: "untouched"): Project {
  const at = host();
  run(at.home, "config", `url.${at.bare}.insteadOf`, "https://github.com/acme/meter.git");
  const start = run(at.home, "rev-parse", "origin/main");
  const commit = (from: string, files: Record<string, string>, onto?: string) => {
    run(at.work, "checkout", "--quiet", "--detach", from);
    if (onto) run(at.work, "merge", "--quiet", "--no-edit", "-X", "theirs", onto);
    for (const [path, text] of Object.entries(files)) write(at.work, path, text);
    run(at.work, "add", "-A");
    run(at.work, "commit", "--quiet", "-m", `wip: write ${Object.keys(files).join(" and ")}`);
    return run(at.work, "rev-parse", "HEAD");
  };
  const push = (head: string, branch: string) => {
    run(at.work, "push", "--quiet", "--force", "origin", `${head}:refs/heads/${branch}`);
    return head;
  };
  const first = commit(start, { "src/parser.ts": FIRST });
  const approved = push(commit(start, { "src/parser.ts": APPROVED }), branchOf(PARSER));
  const third = push(
    commit(approved, { "src/export.ts": "export const csv = 1;\n" }),
    branchOf(EXPORT),
  );
  const moved = commit(start, { "src/report.ts": ROWS.takenIn });
  const landed = landing ? commit(moved, { "src/parser.ts": landing }) : moved;
  // What a branch brought up to date after the landing holds, and what the default branch is now.
  const changed = landing !== undefined && !untouched;
  const later = changed ? commit(landed, { "src/parser.ts": LATER }) : landed;
  const now: Record<string, string> = changed
    ? { "src/parser.ts": NOW, "src/report.ts": ROWS.changedAgain }
    : { "src/report.ts": ROWS.start };
  push(commit(later, now), "main");
  run(at.home, "fetch", "--quiet", "origin");
  const from: Record<Start, [string, string?]> = {
    "the default branch": [later],
    "the approved version": [approved],
    "the approved version, brought up to date by a merge of the default branch": [approved, later],
    "an earlier pushed version": [first],
    "an earlier pushed version, with the approved version merged in": [first, approved],
    "an earlier pushed version, brought up to date by a merge of the default branch": [
      first,
      later,
    ],
    "a third task's version, built on the approved version": [third],
  };
  const heads = Object.fromEntries(
    STARTS.map((name) => {
      const [on, onto] = from[name];
      const panel = { "src/panel.ts": "export const p = 1;\n" };
      return [name, push(commit(on, panel, onto), slug(name))];
    }),
  ) as Record<Start, string>;
  return { at, first, approved, third, landed, later, heads };
}

const STACKED: State =
  "approved and out of the line, with the third task's request stacked on its branch";

type Outcome = {
  /** The batch's changes in order, each with the files its commit changes. */
  batch: string[];
  leftOut: string[];
  waits: string[];
};

const OTHER = "parser: src/parser.ts";
const THIRD = "export: src/export.ts";
const OWN = "panel: src/panel.ts";
const nothing: Outcome = { batch: [], leftOut: [], waits: [] };

/** The starts whose branch holds the earlier version and not the approved one. */
const BEHIND: readonly Start[] = [
  "an earlier pushed version",
  "an earlier pushed version, brought up to date by a merge of the default branch",
];

/** What the rule says, worked out from what each branch holds and what became of the other task. */
function expected({ first, approved }: Project, start: Start, state: State): Outcome {
  const behind = BEHIND.includes(start);
  const becomes =
    // The reviewed pull request's approval covered the approved version alone.
    behind && state === "approved as the outside pull request its task reviewed, out of the line"
      ? "part of the change"
      : BECOMES[state];
  const inLine = becomes === "ahead of it";
  const waiting = becomes === "waited for";
  const itsOwn = becomes === "part of the change";
  const droppedSince = becomes === "dropped since";
  if (start === "the default branch") {
    if (!inLine) return { ...nothing, batch: [OWN] };
    const batch = state === "approved and in line ahead of it" ? [OTHER, OWN] : [OWN, OTHER];
    return { ...nothing, batch };
  }
  if (start === "a third task's version, built on the approved version") {
    if (inLine) return { ...nothing, batch: [OTHER, THIRD, OWN] };
    if (state === STACKED)
      return {
        batch: [],
        leftOut: [`export: ${LEFT_OUT_WORDS.stacked(branchOf(PARSER))}`],
        waits: ["panel behind export"],
      };
    if (waiting) return { ...nothing, waits: ["export behind parser", "panel behind parser"] };
    if (itsOwn) return { ...nothing, batch: ["export: src/export.ts src/parser.ts", OWN] };
    if (droppedSince)
      return {
        batch: [],
        leftOut: [`export: ${LEFT_OUT_WORDS.baseClosed(approved)}`],
        waits: ["panel behind export"],
      };
    return { ...nothing, batch: [THIRD, OWN] };
  }
  // Where the branch holds both, the batch names the first it finds, in the order they were pushed.
  const held = start.startsWith("an earlier pushed version") ? first : approved;
  // The batch that formed left it out for the version it sits on, until its crewmate rebuilds it.
  if (behind && state === "its approval ended once the batch had formed")
    return { ...nothing, leftOut: [`panel: ${LEFT_OUT_WORDS.behindBase(approved)}`] };
  if (waiting) return { ...nothing, waits: ["panel behind parser"] };
  if (itsOwn) return { ...nothing, batch: ["panel: src/panel.ts src/parser.ts"] };
  if (droppedSince) return { ...nothing, leftOut: [`panel: ${LEFT_OUT_WORDS.baseClosed(held)}`] };
  const ahead = inLine ? [OTHER] : [];
  return behind
    ? { ...nothing, batch: ahead, leftOut: [`panel: ${LEFT_OUT_WORDS.behindBase(approved)}`] }
    : { ...nothing, batch: [...ahead, OWN] };
}

/** The other task reviews an outside pull request at `headSha`, whose versions its record keeps as that one's. */
function reviewed(tasks: TaskService, headSha: string, approved: boolean): void {
  const review: MergeReview = {
    id: "review-12",
    kind: "github",
    host: "github.com",
    owner: "acme",
    name: "meter",
    number: 12,
    headSha,
    headRepo: "lin/meter",
    base: "main",
    branch: "patch-1",
    method: "squash",
    title: PARSER.title,
    at: 1,
  };
  const { target } = approvalOf(PARSER);
  seedDelivery(tasks, PARSER.id, {
    mode: "direct-pr",
    mergeReviews: [review],
    checkTarget: review,
    prNumber: 12,
    prBase: "main",
    headSha,
    ...(approved
      ? {
          mergeAuthorization: approvalOf(
            { ...PARSER, head: headSha },
            {
              review,
              target: { ...target, branch: "patch-1", prNumber: 12 },
            },
          ),
        }
      : {}),
  });
}

async function outcome(
  { at: { home: repo }, first, approved, third, landed, later, heads }: Project,
  start: Start,
  state: State,
  joined: (typeof JOINED)[number],
): Promise<Outcome> {
  const git = (forge: BatchHostForge) => {
    // The app's own reading of what a branch sits on, in place of the stand-in's.
    const { unnamedBase: _none, ...standIn } = standInGit(forge);
    return { ...standIn, combine };
  };
  const at = home(git, { path: repo, startsAt: AT });
  const batches = () => at.batches();
  await batches().control(REPO, { control: "pause" });
  const parser = { ...PARSER, head: approved };
  const pushed = (change: Change, branch: string, approval?: Partial<MergeAuthorization>) =>
    seedDelivery(at.tasks, change.id, {
      mode: "direct-pr",
      headSha: change.head,
      ...(approval
        ? {
            mergeAuthorization: approvalOf(change, {
              ...approval,
              target: { ...approvalOf(change).target, branch },
            }),
          }
        : {}),
    });
  const task = (change: Change, branch: string, approval?: Partial<MergeAuthorization>) => {
    insertTask(at.tasks, { id: change.id, repoId: REPO, branch });
    pushed(change, branch, approval);
  };
  /** The approval of a change at `head`, carried there by an accepted repair onto `newBase`. */
  const movedOnto = (newBase: string, head: string): Partial<MergeAuthorization> => ({
    approvedHead: BEFORE_THE_MOVE,
    lineage: [
      {
        fromHead: BEFORE_THE_MOVE,
        toHead: head,
        newBase,
        impact: "none",
        changedPaths: [],
        evidence: "the same change on another base",
        validation: "read both differences",
        generation: 1,
        at: 2,
      },
    ],
  });
  const moved = state.includes("a repair moved the change onto it");
  const outside = state.includes("pull request its task reviewed");
  insertTask(at.tasks, {
    id: PARSER.id,
    repoId: REPO,
    branch: branchOf(PARSER),
    ...(state.startsWith("approved for another branch")
      ? { shape: { kind: "implement", into: "release/2" } }
      : {}),
  });
  const consent: Record<State, Partial<MergeAuthorization> | undefined> = {
    "approved and in line ahead of it": {},
    "approved and in line after it": {},
    "approved and out of the line": {},
    "approved while the change waited, out of the line": undefined,
    "approved and out of the line, with the third task's request stacked on its branch": {},
    "approved as the outside pull request its task reviewed, out of the line": {},
    "approved for another branch": {},
    "approved for another branch, and a repair moved the change onto it": {},
    "its approval ended": { status: "revoked" },
    "its approval ended while the change waited": {},
    "its approval ended once the batch had formed": {},
    merged: { status: "consumed", receipt: { head: approved, sha: landed, at: 5 } },
    "merged, with the third task's request still stacked on its branch": {
      status: "consumed",
      receipt: { head: approved, sha: landed, at: 5 },
    },
    "merged, with a receipt that names no commit": {
      status: "consumed",
      receipt: { head: approved, at: 5 },
    },
    "closed unmerged before": { status: "revoked" },
    "closed unmerged after a repair moved the change onto it, before the change was in line": {
      status: "revoked",
    },
    "closed unmerged while the change waited": {},
    "never approved": undefined,
    "never approved, and a repair moved the change onto it": undefined,
    "only a pull request its task reviewed, and a repair moved the change onto it": undefined,
  };
  if (outside) {
    reviewed(at.tasks, first, false);
    reviewed(at.tasks, approved, consent[state] !== undefined);
  } else {
    pushed({ ...parser, head: first }, branchOf(PARSER));
    pushed(parser, branchOf(PARSER), consent[state]);
  }
  if (BECOMES[state] === "merged")
    at.tasks.close(PARSER.id, { status: "done", reason: "merged", actor: "host" });
  if (state === "closed unmerged before" || state.startsWith("closed unmerged after a repair"))
    at.tasks.close(PARSER.id, { status: "dropped", reason: "cancelled", actor: "captain" });

  const inLine = (change: Change, branch: string, approvedAt: number) => ({
    taskId: change.id,
    branch,
    head: change.head,
    title: change.title,
    body: "",
    at: approvedAt,
  });
  const panel = { ...LEGEND, head: heads[start] };
  const line = [inLine(panel, slug(start), 3)];
  const under: Record<Start, string> = {
    "the default branch": later,
    "the approved version": approved,
    "the approved version, brought up to date by a merge of the default branch": approved,
    "an earlier pushed version": first,
    "an earlier pushed version, with the approved version merged in": approved,
    "an earlier pushed version, brought up to date by a merge of the default branch": first,
    "a third task's version, built on the approved version": third,
  };
  task(panel, slug(start), moved ? movedOnto(under[start], panel.head) : {});
  if (start === "a third task's version, built on the approved version") {
    const csv = { ...EXPORT, head: third };
    task(csv, branchOf(EXPORT), moved ? movedOnto(approved, csv.head) : {});
    const stacked = state.includes("stacked on its branch")
      ? { number: 21, base: branchOf(PARSER) }
      : {};
    if (stacked.number)
      seedDelivery(at.tasks, csv.id, { prNumber: stacked.number, prBase: stacked.base });
    line.push({ ...inLine(csv, branchOf(EXPORT), 4), ...stacked });
  }
  const endsLater = state === "its approval ended while the change waited";
  const endsInBatch = state === "its approval ended once the batch had formed";
  if (state === "approved and in line ahead of it" || endsLater || endsInBatch)
    line.push(inLine(parser, branchOf(PARSER), 1));
  if (state === "approved and in line after it") line.push(inLine(parser, branchOf(PARSER), 9));
  if (joined === "now") for (const change of line) await at.enqueue(change);
  else {
    const record = at.repos.get(REPO)?.batch ?? EMPTY_BATCH_RECORD;
    at.repos.recordBatch(REPO, { ...record, line: line.toSorted((a, b) => a.at - b.at) });
    at.restart();
  }
  await at.pass();
  if (state === "approved while the change waited, out of the line")
    pushed(parser, branchOf(PARSER), {});
  if (endsLater) pushed(parser, branchOf(PARSER), { status: "revoked" });
  if (state === "closed unmerged while the change waited") {
    pushed(parser, branchOf(PARSER), { status: "revoked" });
    at.tasks.close(PARSER.id, { status: "dropped", reason: "cancelled", actor: "captain" });
  }
  await batches().control(REPO, { control: "resume" });
  await at.pass();
  if (endsInBatch) {
    expect(at.record().open?.members.map((member) => member.taskId)).toContain(PARSER.id);
    pushed(parser, branchOf(PARSER), { status: "revoked" });
    await at.pass();
    await at.pass();
  }

  const names: Record<string, string> = {};
  for (const [name, { id }] of Object.entries({ parser: PARSER, export: EXPORT, panel: LEGEND })) {
    names[id] = name;
    // The line's answer names a task by its key.
    const key = at.tasks.get(id)?.key;
    if (key) names[key] = name;
  }
  const record = at.record();
  return {
    batch: (record.open?.members ?? []).map((member) => {
      const files = run(repo, "diff", "--name-only", `${member.commit}^`, member.commit);
      return `${names[member.taskId]}: ${files.split("\n").join(" ")}`;
    }),
    leftOut: record.leftOut.map((left) => `${names[left.taskId]}: ${left.reason}`),
    waits: record.line
      .map((change) => {
        const place = batches().standing(REPO, change.taskId, change.head);
        const behind = place?.state === "waiting" ? place.behind?.taskId : undefined;
        return `${names[change.taskId]} behind ${behind ? names[behind] : "nothing"}`;
      })
      .toSorted(),
  };
}

let projects: { settled: Project; merged: Project; untouched: Project; unmerged: Project };
beforeAll(() => {
  projects = {
    settled: project(SETTLED),
    merged: project(APPROVED),
    untouched: project(APPROVED, "untouched"),
    unmerged: project(),
  };
});
/**
 * Only the receipt tells of a landing that settled the work; the branch's history tells of one that
 * took it as it was. A request stacked on that work's branch goes in while the default branch still
 * holds that work.
 */
const PROJECTS: Partial<Record<State, keyof typeof projects>> = {
  merged: "settled",
  "merged, with a receipt that names no commit": "merged",
  "merged, with the third task's request still stacked on its branch": "untouched",
};

describe("a change whose record names no base, moved onto another task's version", () => {
  it.each(STARTS)("goes in, waits or is left out by the rule, built on %s", async (start) => {
    const wrong: { state: State; joined: string; got: Outcome; rule: Outcome }[] = [];
    for (const state of STATES)
      for (const joined of JOINED) {
        const at = projects[PROJECTS[state] ?? "unmerged"];
        const got = await outcome(at, start, state, joined);
        const rule = expected(at, start, state);
        if (JSON.stringify(got) !== JSON.stringify(rule)) wrong.push({ state, joined, got, rule });
      }
    expect(wrong).toEqual([]);
  });

  /**
   * Intent: the independent review's finding on INF-18663: a batch carries an outside pull request's
   * own commits, and what a batch's version under a change carried is the rules' for a change rebuilt
   * on one (docs/forge.md, "A change rebuilt while it waits"), never a wait behind that request's task.
   */
  it("leaves what a batch's version under it carried to the rules for a change rebuilt on one", async () => {
    const { at: lives, approved } = projects.unmerged;
    const at = home(standInGit, { path: lives.home, startsAt: AT });
    run(lives.work, "checkout", "--quiet", "--detach", "origin/main");
    run(lives.work, "merge", "--quiet", "--no-ff", "--no-edit", approved);
    const batch = run(lives.work, "rev-parse", "HEAD");
    write(lives.work, "src/panel.ts", "export const p = 1;\n");
    run(lives.work, "add", "-A");
    run(lives.work, "commit", "--quiet", "-m", "wip: write the panel");
    const head = run(lives.work, "rev-parse", "HEAD");
    run(lives.home, "fetch", "--quiet", lives.work, head);
    insertTask(at.tasks, { id: PARSER.id, repoId: REPO, branch: branchOf(PARSER) });
    reviewed(at.tasks, approved, true);
    insertTask(at.tasks, { id: LEGEND.id, repoId: REPO, branch: branchOf(LEGEND) });
    const record = at.tasks.get(LEGEND.id);
    if (!record) throw new Error("the change's task was seeded");
    const sitsOn = () => unnamedBase(at.tasks, record, lives.home, head, at.repos);

    expect(await sitsOn()).toEqual({ after: PARSER.id, base: "patch-1" });
    at.repos.recordBatch(REPO, {
      ...EMPTY_BATCH_RECORD,
      endedVersions: [{ head: batch, at: AT, tasks: [] }],
    });
    expect(await sitsOn()).toBeUndefined();
  });
});

/**
 * Intent: INF-18534's goal, "a change built on another change's earlier version goes into the batch
 * without what the newer version dropped, or is left out", for a change whose record names no base:
 * docs/forge.md holds it to every rule for one whose record does. The other task wrote its newer
 * version again from the default branch, so the two are on separate lines. The kinds of dropped work
 * are combine.droppedWork.bounded.test.ts's.
 */
it.each([
  ["while that task is ahead of it in line", false],
  ["once that task merged and the branch was brought up to date", true],
])(
  "leaves out a moved change that brings back what the other task's approved version dropped, %s",
  async (_when, merged) => {
    const lives = host();
    run(lives.home, "config", `url.${lives.bare}.insteadOf`, "https://github.com/acme/meter.git");
    const commit = (path: string, text: string) => {
      write(lives.work, path, text);
      run(lives.work, "add", "-A");
      run(lives.work, "commit", "--quiet", "-m", `wip: write ${path}`);
      return run(lives.work, "rev-parse", "HEAD");
    };
    const push = (branch: string) =>
      run(lives.work, "push", "--quiet", "origin", `HEAD:refs/heads/${branch}`);
    const start = run(lives.home, "rev-parse", "origin/main");
    run(lives.work, "checkout", "--quiet", "--detach", start);
    const approved = commit("src/parser.ts", APPROVED);
    push(branchOf(PARSER));
    run(lives.work, "checkout", "--quiet", "--detach", start);
    const landed = merged ? commit("src/parser.ts", APPROVED) : undefined;
    if (landed) push("main");
    run(lives.work, "checkout", "--quiet", "--detach", start);
    commit("src/parser.ts", FIRST);
    const earlier = commit("src/zones.ts", "export const zones = ['UTC'];\n");
    commit("src/panel.ts", "export const p = 1;\n");
    for (const newer of [approved, ...(landed ? [landed] : [])])
      run(lives.work, "merge", "--quiet", "--no-edit", "-X", "theirs", newer);
    const head = run(lives.work, "rev-parse", "HEAD");
    push(branchOf(LEGEND));
    run(lives.home, "fetch", "--quiet", "origin");
    const lines = run(lives.home, "merge-base", "--independent", approved, earlier).split("\n");
    expect(lines.toSorted()).toEqual([approved, earlier].toSorted());

    const at = home(
      (forge) => {
        const { unnamedBase: _none, ...standIn } = standInGit(forge);
        return { ...standIn, combine };
      },
      { path: lives.home, startsAt: AT },
    );
    insertTask(at.tasks, { id: PARSER.id, repoId: REPO, branch: branchOf(PARSER) });
    insertTask(at.tasks, { id: LEGEND.id, repoId: REPO, branch: branchOf(LEGEND) });
    seedDelivery(at.tasks, PARSER.id, { headSha: earlier });
    await at.batches().control(REPO, { control: "pause" });
    const parser = { ...PARSER, head: approved };
    const panel = { ...LEGEND, head };
    seedDelivery(at.tasks, PARSER.id, {
      headSha: approved,
      mergeAuthorization: approvalOf(
        parser,
        landed ? { status: "consumed", receipt: { head: approved, sha: landed, at: 5 } } : {},
      ),
    });
    seedDelivery(at.tasks, LEGEND.id, { headSha: head, mergeAuthorization: approvalOf(panel) });
    if (landed) at.tasks.close(PARSER.id, { status: "done", reason: "merged", actor: "host" });
    for (const [n, change] of [...(landed ? [] : [parser]), panel].entries())
      await at.enqueue({
        taskId: change.id,
        branch: branchOf(change),
        head: change.head,
        title: change.title,
        body: "",
        at: n + 1,
      });
    await at.batches().control(REPO, { control: "resume" });
    await at.pass();

    expect(at.members() ?? []).toEqual(landed ? [] : [PARSER.id]);
    expect(at.record().leftOut.map(({ taskId, reason }) => [taskId, reason])).toEqual([
      [
        LEGEND.id,
        LEFT_OUT_WORDS.parentDropped({ version: earlier, files: ["src/zones.ts"] }, approved),
      ],
    ]);
  },
);

/**
 * Intent: the independent review's finding on INF-18663: one task's versions on separate lines, as
 * when it wrote its change again from the default branch, are still one task to wait behind, while
 * docs/forge.md leaves a branch unmarked where two tasks' versions are on separate lines.
 */
it("names the task whose versions hold the newest of each other task's under a moved change", async () => {
  const lives = host();
  const at = home(standInGit, { path: lives.home, startsAt: AT });
  const start = run(lives.home, "rev-parse", "origin/main");
  let written = 0;
  const commit = (...from: string[]) => {
    run(lives.work, "checkout", "--quiet", "--detach", from[0] ?? start);
    for (const other of from.slice(1)) run(lives.work, "merge", "--quiet", "--no-edit", other);
    written += 1;
    write(lives.work, `src/part${written}.ts`, "export {};\n");
    run(lives.work, "add", "-A");
    run(lives.work, "commit", "--quiet", "-m", `wip: write part ${written}`);
    return run(lives.work, "rev-parse", "HEAD");
  };
  const versions = (change: Change, ...heads: string[]) => {
    insertTask(at.tasks, { id: change.id, repoId: REPO, branch: branchOf(change) });
    for (const head of heads)
      seedDelivery(at.tasks, change.id, {
        headSha: head,
        mergeAuthorization: approvalOf({ ...change, head }),
      });
  };
  const [parser, parserAgain] = [commit(), commit()];
  const [onParser, onParserAgain, alone] = [commit(parser), commit(parserAgain), commit()];
  versions(PARSER, parser, parserAgain);
  versions(EXPORT, onParser, onParserAgain, alone);
  insertTask(at.tasks, { id: LEGEND.id, repoId: REPO, branch: branchOf(LEGEND) });
  const record = at.tasks.get(LEGEND.id);
  if (!record) throw new Error("the change's task was seeded");
  const under = async (...from: string[]) => {
    const head = commit(...from);
    run(lives.home, "fetch", "--quiet", lives.work, head);
    return (await unnamedBase(at.tasks, record, lives.home, head, at.repos))?.after;
  };

  const open = {
    "both versions of one task": await under(parser, parserAgain),
    "a version on the other's newer one, beside the other's older": await under(
      parser,
      onParserAgain,
    ),
    "an older version on the other's, beside its newer one on none": await under(onParser, alone),
    "a version on the other's older one, beside the other's newer": await under(
      onParser,
      parserAgain,
    ),
    "a version of each on none": await under(parserAgain, alone),
  };
  // The other task merges at its newer version, and each branch then takes in the default branch.
  const landed = commit();
  run(lives.work, "push", "--quiet", "origin", `${landed}:refs/heads/main`);
  run(lives.home, "fetch", "--quiet", "origin");
  seedDelivery(at.tasks, PARSER.id, {
    mergeAuthorization: approvalOf(
      { ...PARSER, head: parserAgain },
      { status: "consumed", receipt: { head: parserAgain, sha: landed, at: 5 } },
    ),
  });
  at.tasks.close(PARSER.id, { status: "done", reason: "merged", actor: "host" });

  expect({
    ...open,
    "the merged version": await under(parserAgain, landed),
    "the version before the merged one": await under(parser, landed),
    "the version before the merged one, beside one of an open task": await under(
      parser,
      landed,
      alone,
    ),
  }).toEqual({
    "both versions of one task": PARSER.id,
    "a version on the other's newer one, beside the other's older": EXPORT.id,
    "an older version on the other's, beside its newer one on none": EXPORT.id,
    "a version on the other's older one, beside the other's newer": undefined,
    "a version of each on none": undefined,
    "the merged version": undefined,
    "the version before the merged one": PARSER.id,
    "the version before the merged one, beside one of an open task": EXPORT.id,
  });
});

/**
 * Intent: the independent review's finding on INF-18663: one waiting change whose branch keeps
 * timing out must not stop the open batch from being followed and merged, while no batch forms with
 * that change until what it sits on is known.
 */
it("follows the open batch, and forms none, while what a waiting change sits on cannot be read in time", async () => {
  const timedOut = Object.assign(new Error("git took too long"), { killed: true });
  let answers = false;
  const at = home((forge) => ({
    ...standInGit(forge),
    unnamedBase: async (change) => {
      if (change.taskId === EXPORT.id && !answers) throw timedOut;
      return undefined;
    },
  }));
  at.approve(PARSER);
  await at.pass();
  expect(at.members()).toEqual([PARSER.id]);
  at.approve(EXPORT);
  await at.pass();
  at.forge.report([{ name: "build", state: "success" }], "clean");
  await at.pass();
  await at.pass();

  expect(at.forge.batch?.merged).toBe(true);
  expect(at.members()).toBeUndefined();
  expect(at.record().line.map((change) => change.taskId)).toEqual([EXPORT.id]);

  answers = true;
  await at.pass();
  expect(at.members()).toEqual([EXPORT.id]);
});
