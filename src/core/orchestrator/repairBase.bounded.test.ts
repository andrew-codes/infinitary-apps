import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type BatchMember, type BatchRecord, EMPTY_BATCH_RECORD } from "@shared/batches";
import type { MergeRepairDeclaration } from "@shared/checkRepair";
import type { MergeReview } from "@shared/mergeReview";
import type { WorkShape } from "@shared/routingPolicy";
import { afterEach, expect, it, vi } from "vitest";
import { type Host, host, run, write } from "../../../tests/helpers/combineHost";
import { freshDatabase } from "../../../tests/helpers/database";
import { noSurfaceProof } from "../../../tests/helpers/liveValidation";
import { FakeForge } from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { standingApproval } from "../../../tests/helpers/settleHarness";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { withBatchVersions } from "../batches/branchVersions";
import type { MergeAuthorization } from "../storage/taskRecordTypes";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { RepoRegistry } from "../workspace/repoRegistry";
import { seedProject } from "../workspace/seedProject";
import { currentCarefulApproval } from "./carefulRepair";
import { ChangeContext } from "./changeContext";
import { createChangeDelivery } from "./changeDelivery";

/**
 * The rule (docs/delivery-rigor.md, "Repairs"; INF-18671's and INF-18695's goals): a repair of an
 * approved change, at any rigor, keeps the change's approval only on a base whose work is approved
 * for the branch the change merges into. That base is a commit of that branch, whether its newest
 * or an older one; a version of the project's batches whose changes all still go in, or one the
 * change is carried from as its own difference alone; or another task's version that, as the
 * repair is declared, a merge approval of that task puts into that branch - one that covers the
 * version, stands or was spent by its merge, and names this project's address and a request into
 * that branch, of a task that is open or closed with its work merged. Any other task's work under
 * that version goes in by the same rule, unless the change's own record makes it wait behind that
 * task, or that work goes in with the approved version as its own. The branch the change merges
 * into is the one its approval names. A repair is read from its new base, so any other base would
 * bring in work nobody approved there.
 *
 * Bounded checks: every case below at each rigor, each a crewmate's own declaration through the
 * check service, over the record's real writers. The expected answer is typed from the rule for
 * each value, never read from the code. Git's reading of the lineage is a stand-in that finds the
 * approved work unchanged (`repairLineage.bounded.test.ts` owns it), so only the base decides.
 */

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** The app's git commands since the last declaration began, and the one that fails, if any. */
const reads = vi.hoisted(() => ({ made: [] as string[], fails: undefined as string | undefined }));
vi.mock("../workspace/git", async (importOriginal) => {
  const real = await importOriginal<typeof import("../workspace/git")>();
  return {
    ...real,
    git: async (...call: Parameters<typeof real.git>) => {
      const read = call[1].join(" ");
      reads.made.push(read);
      if (read === reads.fails) throw new Error("git ended before it answered");
      return real.git(...call);
    },
  };
});

// Integration budget (docs/test-cohorts/repair-base-check.md): 972 declarations in one test.
vi.setConfig({ testTimeout: 85_000 });

afterEach(() => vi.restoreAllMocks());

const ORIGIN = "https://github.com/acme/meter.git";
const RIGORS = ["reviewed", "standard"] as const;
type Rigor = (typeof RIGORS)[number];
const REFUSED: Record<Rigor, string> = {
  reviewed: "could not verify the repaired head and its base at the approved destination",
  standard: "Repair declaration refused: ",
};
/** A branch that work of its own goes into, beside the default branch. */
const RELEASE = "release/2";

/** Whose project the other task's version is in. */
const PROJECTS = { "this project": true, "another project": false };
/** What the version is to the other task's approval. */
const VERSIONS = {
  "the version it approved": true,
  "a repair it accepted": true,
  "a later push it does not cover": false,
};
const APPROVALS = {
  none: false,
  standing: true,
  consumed: true,
  revoked: false,
  invalidated: false,
  superseded: false,
};
/** Whether the other task is open or closed with its work merged, which a dropped one never is. */
const CLOSES = { live: true, merged: true, dropped: false };
/** Where the other task's change merges; the declaring change goes into the default branch, main. */
const DESTINATIONS = {
  "the default branch": true,
  "a pull request into main": true,
  "a branch of its own": false,
  "a pull request into a release branch": false,
  "the project's former address": false,
  // The branch's row follows the request the task opened since, so where the approved one goes is
  // read from the reviewed request the approval kept, or from the row a merged request keeps.
  "a release request, before one into main": false,
  "a request into main, before a release one": "once it merged",
  "a reviewed release request, before one into main": false,
  "a reviewed request into main, before a release one": true,
};
const names = <T extends object>(values: T) => Object.keys(values) as (keyof T & string)[];

/** The declaring changes' pushed branches and the branches work goes into, past every base of another task. */
class PushedBranches extends FakeForge {
  override change = null;
  constructor(private readonly tips: Record<string, string>) {
    super();
  }
  async branchHead(branch: string): Promise<string> {
    return this.tips[branch] ?? branch.replace("inf/own-", "repaired-");
  }
}

function world(
  dir = scratchDir("infinitary-repair-base-"),
  tips: Record<string, string> = { main: "mainmovedon" },
) {
  const db = freshDatabase();
  const tasks = new TaskService({ db, now: () => 1_000, strict: true });
  for (const [id, path, origin] of [
    ["meter", dir, ORIGIN],
    ["gauge", scratchDir("infinitary-repair-base-"), "https://github.com/acme/gauge.git"],
  ] as const)
    seedProject(db, { id, name: id, path, origin, delivery: "queue-pr" });
  const repos = new RepoRegistry(db, dir);
  const service = createChangeDelivery({
    tasks,
    repos,
    forgeFor: () => new PushedBranches(tips),
    validateRange: async () => {},
    // A declaration also looks up the branch its work goes into, for the lineage alone, which is
    // a stand-in here. Answering it saves two reads by git per declaration, within the test's budget.
    workspace: {
      reviewChangeReading: async () => null,
      taskReviewBase: async () => "refs/remotes/origin/main",
    },
    lineageFacts: async () => ({
      known: true,
      toHeadHere: true,
      baseInTo: true,
      approvedPaths: ["src/meter.ts"],
      repairedPaths: ["src/meter.ts"],
    }),
  });
  return { tasks, repos, service, dir };
}

type Case = {
  project: keyof typeof PROJECTS;
  version: keyof typeof VERSIONS;
  approval: keyof typeof APPROVALS;
  close: keyof typeof CLOSES;
  destination: keyof typeof DESTINATIONS;
};

/** An approval as the app records one: its target names the project's address and the request. */
function approvalOf(
  id: string,
  target: { repoId: string; owner?: string; branch: string; prNumber?: number },
  over: Partial<MergeAuthorization>,
): MergeAuthorization {
  const approval = standingApproval();
  const { prNumber: _number, ...place } = approval.target;
  return {
    ...approval,
    id,
    target: { ...place, owner: "acme", name: target.repoId, ...target },
    ...over,
  };
}

/** The request each destination was approved for, and the one its task has opened since. */
const REQUESTS: Partial<
  Record<
    keyof typeof DESTINATIONS,
    { number: number; base: string; reviewed?: true; since?: { number: number; base: string } }
  >
> = {
  "a pull request into main": { number: 31, base: "main" },
  "a pull request into a release branch": { number: 31, base: RELEASE },
  "a release request, before one into main": {
    number: 23,
    base: RELEASE,
    since: { number: 24, base: "main" },
  },
  "a request into main, before a release one": {
    number: 23,
    base: "main",
    since: { number: 24, base: RELEASE },
  },
  "a reviewed release request, before one into main": {
    number: 23,
    base: RELEASE,
    reviewed: true,
    since: { number: 24, base: "main" },
  },
  "a reviewed request into main, before a release one": {
    number: 23,
    base: "main",
    reviewed: true,
    since: { number: 24, base: RELEASE },
  },
};

/**
 * Commits written in one go over main's newest one, which hold no file of their own: `under` names
 * the one each is on, main's newest when absent. Answers each name's commit.
 */
function commits(at: Host, wanted: readonly { name: string; under?: string }[]) {
  const marks = new Map(wanted.map(({ name }, index) => [name, index + 1]));
  const main = run(at.home, "rev-parse", "origin/main");
  const stream = wanted.map(({ name, under }) =>
    [
      "commit refs/infinitary/written",
      `mark :${marks.get(name)}`,
      "committer Ada Crew <ada@example.com> 1700000000 +0000",
      `data ${Buffer.byteLength(name)}`,
      name,
      `from ${under ? `:${marks.get(under)}` : main}`,
      "",
    ].join("\n"),
  );
  const saved = join(at.home, ".git", "written-marks");
  execFileSync(
    "git",
    ["-C", at.home, "fast-import", "--quiet", "--force", `--export-marks=${saved}`],
    {
      input: stream.join("\n"),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const written = new Map(
    readFileSync(saved, "utf8")
      .trim()
      .split("\n")
      .map((line) => line.slice(1).split(" ") as [string, string]),
  );
  return (name: string): string => {
    const commit = written.get(String(marks.get(name)));
    if (!commit) throw new Error(`no commit was written for ${name}`);
    return commit;
  };
}

/** The review of a request, which an approval given on it keeps. */
function reviewOf(
  id: string,
  name: string,
  branch: string,
  headSha: string,
  request: { number: number; base: string },
): MergeReview {
  return {
    ...{ id, name, branch, headSha, number: request.number, base: request.base },
    kind: "github",
    host: "github.com",
    owner: "acme",
    method: "squash",
    title: "feat: export the meter",
    at: 1,
  };
}

/** The other task's change, with the version the repair sits on and the approval it had. */
function other(tasks: TaskService, dir: string, n: number, at: Case, base = `base-${n}`): void {
  const id = `other-${n}`;
  const branch = `inf/${id}`;
  const repoId = at.project === "this project" ? "meter" : "gauge";
  const request = REQUESTS[at.destination];
  seedTask(tasks, {
    id,
    title: "Export the meter",
    status: "completed",
    repoId,
    repoDir: dir,
    branch,
    ...(at.destination === "a branch of its own"
      ? { shape: { kind: "implement", into: RELEASE } }
      : {}),
  });
  const approvedHead = at.version === "the version it approved" ? base : `first-${n}`;
  const review = request?.reviewed && reviewOf(`mr${n}`, repoId, branch, approvedHead, request);
  seedDelivery(tasks, id, {
    headSha: base,
    ...(request ? { prNumber: request.number, prBase: request.base } : {}),
    ...(at.approval === "none"
      ? {}
      : {
          mergeAuthorization: approvalOf(
            `approval-${id}`,
            {
              repoId,
              branch,
              ...(request ? { prNumber: request.number } : {}),
              ...(at.destination === "the project's former address" ? { owner: "acme-old" } : {}),
            },
            {
              approvedHead,
              status: at.approval,
              ...(at.approval === "consumed"
                ? {
                    receipt: {
                      head: at.version === "a later push it does not cover" ? approvedHead : base,
                      sha: `merged-${n}`,
                      at: 3,
                    },
                  }
                : {}),
              ...(review ? { review } : {}),
              lineage:
                at.version === "a repair it accepted"
                  ? [
                      {
                        fromHead: approvedHead,
                        toHead: base,
                        newBase: "mainearlier",
                        impact: "none",
                        changedPaths: [],
                        evidence: "brought up to date with the default branch",
                        validation: "the unit tests",
                        generation: 1,
                        at: 2,
                      },
                    ]
                  : [],
            },
          ),
        }),
  });
  if (request?.since)
    seedDelivery(tasks, id, {
      headSha: `next-${n}`,
      prNumber: request.since.number,
      prBase: request.since.base,
    });
  if (at.close === "merged") tasks.close(id, { status: "done", reason: "merged", actor: "host" });
  if (at.close === "dropped")
    tasks.close(id, { status: "dropped", reason: "discarded", actor: "captain" });
}

/** A request of the change's own, as its record keeps the one its branch shows now. */
const requestAt = ({ number, base }: { number: number; base: string }) => ({
  prNumber: number,
  prUrl: `https://github.com/acme/meter/pull/${number}`,
  prBase: base,
});

/** The approved change, with its repair pushed; its record names no base unless `shape` does. */
function own(
  tasks: TaskService,
  dir: string,
  n: number,
  rigor: Rigor,
  shape?: Omit<WorkShape, "kind">,
  request?: (typeof REQUESTS)[keyof typeof REQUESTS],
): string {
  const id = `own-${n}`;
  const branch = `inf/${id}`;
  const head = `approved-${n}`;
  seedTask(tasks, {
    id,
    title: "Ship the meter",
    status: "completed",
    repoId: "meter",
    repoDir: dir,
    branch,
    ...(shape ? { shape: { kind: "implement", ...shape } } : {}),
  });
  const proof = noSurfaceProof(head);
  if (rigor === "reviewed")
    tasks.updateFields(id, { policies: { rigor: "reviewed" } }, "firstmate");
  seedDelivery(tasks, id, {
    headSha: head,
    ...(request ? requestAt(request) : {}),
    mergeAuthorization: approvalOf(
      `approval-${id}`,
      { repoId: "meter", branch, ...(request ? { prNumber: request.number } : {}) },
      {
        approvedHead: head,
        ...(request?.reviewed
          ? { review: reviewOf(`own-${n}`, "meter", branch, head, request) }
          : {}),
      },
    ),
    ...(rigor === "reviewed"
      ? {
          reviewSha: head,
          reviewVerdict: "pass",
          liveValidation: proof,
          carefulApprovals: [
            {
              offerId: "offer-1",
              at: 1,
              target: { repoId: "meter", origin: ORIGIN, branch },
              head,
              reviewHead: head,
              proofHead: head,
              proofRevision: 1,
              scenarioRevision: proof.scenarioRevision,
              scope: "same-change",
            },
          ],
        }
      : {}),
  });
  if (request?.since) seedDelivery(tasks, id, { headSha: head, ...requestAt(request.since) });
  return id;
}

/** The crewmate declares its repair on `newBase`: whether the approval now covers it, and the answer. */
async function declared(
  { tasks, service }: Pick<ReturnType<typeof world>, "tasks" | "service">,
  n: number,
  rigor: Rigor,
  newBase: string,
) {
  const id = `own-${n}`;
  const conflictRepair: MergeRepairDeclaration = {
    fromHead: `approved-${n}`,
    toHead: `repaired-${n}`,
    newBase,
    impact: "none",
    changedPaths: [],
    evidence: "moved onto that version with the change as it was approved",
    validation: "the unit tests",
  };
  const answer = await service.checkTool.checkForCrew(id, { conflictRepair });
  const record = tasks.get(id);
  const covers =
    record?.delivery?.mergeAuthorization?.lineage.at(-1)?.toHead === `repaired-${n}` &&
    (rigor === "standard" || currentCarefulApproval(record)?.repair?.toHead === `repaired-${n}`);
  return { covers, answer };
}

it.each(RIGORS)(
  "keeps an approval at the %s rigor on another task's version only where that task's merge approval puts it in, in every bounded case",
  async (rigor) => {
    // Main holds none of these versions; the next test reads that from the project itself.
    const project = host();
    const main = run(project.home, "rev-parse", "origin/main");
    vi.spyOn(ChangeContext.prototype, "forkPoint").mockResolvedValue(main);
    const at = world(project.home);
    const cases = names(PROJECTS).flatMap((project) =>
      names(VERSIONS).flatMap((version) =>
        names(APPROVALS).flatMap((approval) =>
          names(CLOSES).flatMap((close) =>
            names(DESTINATIONS).map(
              (destination): Case => ({ project, version, approval, close, destination }),
            ),
          ),
        ),
      ),
    );
    const base = commits(
      project,
      cases.map((_, n) => ({ name: `base-${n}` })),
    );
    const wrong: string[] = [];
    let kept = 0;
    for (const [n, item] of cases.entries()) {
      other(at.tasks, at.dir, n, item, base(`base-${n}`));
      own(at.tasks, at.dir, n, rigor);
      const { covers, answer } = await declared(at, n, rigor, base(`base-${n}`));
      const expected =
        PROJECTS[item.project] &&
        VERSIONS[item.version] &&
        APPROVALS[item.approval] &&
        CLOSES[item.close] &&
        (DESTINATIONS[item.destination] === "once it merged"
          ? item.approval === "consumed"
          : DESTINATIONS[item.destination]);
      if (covers) kept++;
      if (
        covers !== expected ||
        answer.includes(REFUSED[rigor]) === expected ||
        answer.includes("is not approved to go into main") === expected
      )
        wrong.push(
          `${Object.values(item).join(", ")}: expected ${expected ? "kept" : "refused"}, got ${answer.split("\n")[0]}`,
        );
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(cases).toHaveLength(972);
    expect(kept).toBe(28);
  },
);

/** What became of the other change a batch version carried, and whether its work there still goes in. */
const CARRIED = { "still approved": true, "merged since": true, "withdrawn since": false };
/** Into which of the two branches each commit goes, whatever became of a batch's changes. */
const COMMITS = {
  "main's newest commit": ["main"],
  "an older commit of main": ["main"],
  "the release branch's newest commit": [RELEASE],
  "a commit nothing records": [],
};
/** The project's batches go into main; `always` where only the change's own difference is carried from it. */
const BATCHES = {
  "a version the crewmate was told to rebuild on": "always",
  "the held version its fix is built on": "always",
  "the open batch's version": "with its changes",
  "an earlier version of the open batch": "with its changes",
  "an early run's version, with its fix": "with its changes",
  "an ended batch's version, whose changes had all merged": "never",
  "an ended batch's version, with the changes it carried": "with its changes",
  "an ended batch's version, whose changes no record names": "never",
} as const;

/** The project in real git: main with two commits past where the release branch left it, and work on neither. */
function branches(at: Host) {
  const commit = (path: string) => {
    write(at.work, path, `export const name = "${path}";\n`);
    run(at.work, "add", "-A");
    run(at.work, "commit", "-qm", `feat: add ${path}`);
    return run(at.work, "rev-parse", "HEAD");
  };
  run(at.work, "checkout", "-qb", RELEASE);
  const release = commit("src/hotfix.ts");
  run(at.work, "push", "-q", "origin", RELEASE);
  run(at.work, "checkout", "-q", "main");
  const older = commit("src/legend.ts");
  const newest = commit("src/axis.ts");
  run(at.work, "push", "-q", "origin", "main");
  run(at.work, "checkout", "-qb", "batch");
  const batch = commit("src/export.ts");
  run(at.work, "push", "-q", "origin", "batch");
  run(at.home, "fetch", "-q", "origin", "batch", RELEASE);
  // The checkout names the project's own address, which this computer's git reads from the bare one.
  run(at.home, "config", "remote.origin.url", ORIGIN);
  run(at.home, "config", `url.${at.bare}.insteadOf`, ORIGIN);
  return { release, older, newest, batch };
}

/** The project's batch record where `on` is a version of the kind `base` names, carrying `carried`. */
function batchOf(
  base: keyof typeof BATCHES,
  ownId: string,
  on: string,
  carried: { taskId: string; head: string },
): BatchRecord {
  const member = (taskId: string, head: string): BatchMember => ({
    taskId,
    head,
    branch: `inf/${taskId}`,
    title: "feat(export): add a CSV export",
    body: "",
    at: 1,
    commit: `${head}-in-batch`,
  });
  const open = {
    branch: "infinitary-batch/meter",
    base: "mainmovedon",
    since: 1,
    head: on,
    members: [member(carried.taskId, carried.head)],
  };
  const recombined = { ...open, head: "recombined", members: [member("legend", "legend-head")] };
  const repairSet = { held: ["recombined"], members: [], sentBack: [] };
  switch (base) {
    case "a version the crewmate was told to rebuild on":
      return {
        ...EMPTY_BATCH_RECORD,
        rebuilds: [
          { taskId: ownId, head: "clashed", on, branch: open.branch, members: [carried], at: 1 },
        ],
      };
    case "the held version its fix is built on":
      return {
        ...EMPTY_BATCH_RECORD,
        repairSet: { ...repairSet, held: [on], fixes: [{ taskId: ownId, base: on }] },
      };
    case "the open batch's version":
      return { ...EMPTY_BATCH_RECORD, open };
    case "an earlier version of the open batch":
      return {
        ...EMPTY_BATCH_RECORD,
        open: { ...recombined, earlier: [{ head: on, members: [carried] }] },
      };
    case "an early run's version, with its fix":
      return {
        ...EMPTY_BATCH_RECORD,
        open: recombined,
        repairSet: {
          ...repairSet,
          fixes: [
            {
              taskId: carried.taskId,
              trial: {
                task: carried.taskId,
                version: carried.head,
                head: on,
                base: "recombined",
                members: open.members,
                at: 1,
              },
            },
          ],
        },
      };
    case "an ended batch's version, whose changes had all merged":
      return { ...EMPTY_BATCH_RECORD, endedVersions: [{ head: on, at: 1, tasks: [] }] };
    case "an ended batch's version, with the changes it carried":
      return withBatchVersions({ ...EMPTY_BATCH_RECORD, open }, EMPTY_BATCH_RECORD, 1);
    // As a record saved before the app kept what an ended batch's version carried.
    case "an ended batch's version, whose changes no record names":
      return {
        ...EMPTY_BATCH_RECORD,
        endedVersions: [{ head: on, at: 1, tasks: [carried.taskId] }],
      };
  }
}

it.each(RIGORS)(
  "keeps an approval at the %s rigor on a commit of the branch it merges into and on a batch's version only while its changes go in, in every bounded case",
  async (rigor) => {
    const project = host();
    const at = branches(project);
    const service = world(project.home, { main: at.newest, [RELEASE]: at.release });
    const { tasks, repos, dir } = service;
    const written: Record<keyof typeof COMMITS, string> = {
      "main's newest commit": at.newest,
      "an older commit of main": at.older,
      "the release branch's newest commit": at.release,
      "a commit nothing records": at.batch,
    };
    const bases = [
      ...names(COMMITS).map((base) => ({ base, into: COMMITS[base] as readonly string[] })),
      ...names(BATCHES).flatMap((base) =>
        names(CARRIED).map((carried) => ({
          base,
          carried,
          into:
            BATCHES[base] === "always" || (BATCHES[base] !== "never" && CARRIED[carried])
              ? ["main"]
              : [],
        })),
      ),
    ];
    // Into the release branch no batch version stands, even while its changes go into main.
    const cases = ["main", RELEASE].flatMap((goes) =>
      bases
        .filter(
          (base) => goes === "main" || !("carried" in base) || base.carried === "still approved",
        )
        .map((base) => ({ ...base, goes })),
    );
    const wrong: string[] = [];
    for (const [n, item] of cases.entries()) {
      const id = own(tasks, dir, n, rigor, item.goes === "main" ? undefined : { into: item.goes });
      if ("carried" in item) {
        const carried = { taskId: `other-${n}`, head: `base-${n}` };
        other(tasks, dir, n, {
          project: "this project",
          version: "the version it approved",
          approval: {
            "still approved": "standing",
            "merged since": "consumed",
            "withdrawn since": "revoked",
          }[item.carried] as Case["approval"],
          close: item.carried === "merged since" ? "merged" : "live",
          destination: "the default branch",
        });
        repos.recordBatch("meter", batchOf(item.base, id, at.batch, carried));
      }
      const newBase = "carried" in item ? at.batch : written[item.base];
      const { covers, answer } = await declared(service, n, rigor, newBase);
      const expected = item.into.includes(item.goes);
      if (
        covers !== expected ||
        answer.includes(`is not approved to go into ${item.goes}`) === expected
      )
        wrong.push(
          `${item.base}${"carried" in item ? `, ${item.carried}` : ""}, into ${item.goes}: expected ${expected ? "kept" : "refused"}, got ${answer.split("\n")[0]}`,
        );
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(cases).toHaveLength(40);
  },
);

/** What became of another task's work under the version, and whether it still goes in. */
const FATES = {
  "still approved": true,
  "merged since": true,
  "pushed past its approval": false,
  "withdrawn since": false,
  "dropped since": false,
  "approved for another branch": false,
  "approved on an outside pull request into another branch": false,
};
/** How that work lies under the version above it. */
const HELD = [
  "as the part its record names",
  "as the version its repair moved onto",
  "as a version no record names",
  "only in its record, since it moved off",
] as const;
/** Which task the change's own record puts it behind. */
const BEHIND = ["no task", "the version's task", "the task whose work lies lowest"] as const;
/** Whether that work lies right under the version or under another approved one between. */
const DEPTHS = { "right under it": 1, "two down": 2 };
type Under = {
  fate: keyof typeof FATES;
  held: (typeof HELD)[number];
  behind: (typeof BEHIND)[number];
  depth: keyof typeof DEPTHS;
};

/** A task that reviewed an outside pull request into the release branch, approved at `head`, beside its own change. */
function outsideApproved(tasks: TaskService, id: string, head: string): void {
  const request = { number: 41, base: RELEASE };
  const review = reviewOf(`review-${id}`, "meter", `patch-${id}`, head, request);
  seedDelivery(tasks, id, {
    mergeReviews: [review],
    checkTarget: review,
    prNumber: request.number,
    prBase: request.base,
    headSha: head,
    mergeAuthorization: approvalOf(
      `approval-${id}`,
      { repoId: "meter", branch: review.branch, prNumber: request.number },
      { approvedHead: head, review },
    ),
  });
}

/**
 * The tasks of one case, the version's own first: each approved at its second version, on the
 * approved version of the one below it, whose fate is the last one's alone.
 */
function stack(
  { tasks, dir }: Pick<ReturnType<typeof world>, "tasks" | "dir">,
  n: number,
  { fate, held, depth }: Under,
  at: (name: string) => string,
) {
  const ids = Array.from({ length: DEPTHS[depth] + 1 }, (_, level) => `task-${n}-${level}`);
  for (const [level, id] of [...ids.entries()].reverse()) {
    const branch = `inf/${id}`;
    const under = ids[level + 1];
    const lowest = under === undefined;
    const on = under && at(`${under}-approved`);
    const link = level === ids.length - 2 ? held : "as the part its record names";
    const named = link === HELD[0] || link === HELD[3];
    seedTask(tasks, {
      id,
      title: "Export the meter",
      status: "completed",
      repoId: "meter",
      repoDir: dir,
      branch,
      ...(lowest && fate === "approved for another branch"
        ? { shape: { kind: "implement", into: RELEASE } }
        : {}),
      ...(on && named
        ? {
            shape: {
              kind: "implement",
              built_on: { task: under, branch: `inf/${under}`, head: on },
            },
          }
        : {}),
    });
    const head = at(`${id}-approved`);
    const moved = on !== undefined && link === "as the version its repair moved onto";
    const approval = approvalOf(
      `approval-${id}`,
      { repoId: "meter", branch },
      moved
        ? {
            approvedHead: `first-${id}`,
            lineage: [
              {
                fromHead: `first-${id}`,
                toHead: head,
                newBase: fate === "pushed past its approval" ? at(`${under}-later`) : on,
                impact: "none",
                changedPaths: [],
                evidence: "moved onto the version it needs",
                validation: "the unit tests",
                generation: 1,
                at: 2,
              },
            ],
          }
        : { approvedHead: head },
    );
    // Its first push, which no approval covers, lies under the approved one.
    seedDelivery(tasks, id, { headSha: at(`${id}-first`) });
    if (lowest && fate === "approved on an outside pull request into another branch") {
      outsideApproved(tasks, id, head);
      continue;
    }
    seedDelivery(tasks, id, { headSha: head, mergeAuthorization: approval });
    if (!lowest) continue;
    if (fate === "merged since") {
      const receipt = { head, sha: `merged-${id}`, at: 3 };
      seedDelivery(tasks, id, {
        mergeAuthorization: { ...approval, status: "consumed", receipt },
      });
      tasks.close(id, { status: "done", reason: "merged", actor: "host" });
    }
    if (fate === "pushed past its approval")
      seedDelivery(tasks, id, { headSha: at(`${id}-later`) });
    if (fate === "withdrawn since")
      seedDelivery(tasks, id, { mergeAuthorization: { ...approval, status: "revoked" } });
    if (fate === "dropped since")
      tasks.close(id, { status: "dropped", reason: "discarded", actor: "captain" });
  }
  return ids;
}

it.each(RIGORS)(
  "keeps an approval at the %s rigor on another task's version only while the work of every task under it goes in or the change waits behind it, in every bounded case",
  async (rigor) => {
    const project = host();
    const main = run(project.home, "rev-parse", "origin/main");
    vi.spyOn(ChangeContext.prototype, "forkPoint").mockResolvedValue(main);
    const service = world(project.home);
    const cases = names(FATES).flatMap((fate) =>
      HELD.flatMap((held) =>
        BEHIND.flatMap((behind) =>
          names(DEPTHS).map((depth): Under => ({ fate, held, behind, depth })),
        ),
      ),
    );
    const at = commits(
      project,
      cases.flatMap(({ fate, held, depth }, n) => {
        const levels = Array.from({ length: DEPTHS[depth] + 1 }, (_, level) => level).reverse();
        return levels.flatMap((level) => {
          const id = `task-${n}-${level}`;
          const lowest = level === DEPTHS[depth];
          const left =
            level === DEPTHS[depth] - 1 && held === "only in its record, since it moved off";
          const last = level === DEPTHS[depth] - 1 && fate === "pushed past its approval";
          return [
            {
              name: `${id}-first`,
              ...(lowest || left
                ? {}
                : { under: `task-${n}-${level + 1}-${last ? "later" : "approved"}` }),
            },
            { name: `${id}-approved`, under: `${id}-first` },
            { name: `${id}-later`, under: `${id}-approved` },
          ];
        });
      }),
    );
    const wrong: string[] = [];
    for (const [n, item] of cases.entries()) {
      const ids = stack(service, n, item, at);
      const behind = {
        "no task": undefined,
        "the version's task": ids[0],
        "the task whose work lies lowest": ids.at(-1),
      }[item.behind];
      own(
        service.tasks,
        service.dir,
        n,
        rigor,
        behind
          ? { built_on: { task: behind, branch: `inf/${behind}`, head: at(`${behind}-approved`) } }
          : undefined,
      );
      const { covers, answer } = await declared(service, n, rigor, at(`task-${n}-0-approved`));
      const expected =
        behind !== undefined ||
        FATES[item.fate] ||
        item.held === "only in its record, since it moved off" ||
        // What a dropped task left goes in as part of the approved version that took it over.
        (item.held === "as a version no record names" && item.fate === "dropped since");
      if (covers !== expected || answer.includes("is not approved to go into main") === expected)
        wrong.push(
          `${Object.values(item).join(", ")}: expected ${expected ? "kept" : "refused"}, got ${answer.split("\n")[0]}`,
        );
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(cases).toHaveLength(168);
  },
);

/** Work under the version that no longer goes in, each found by one of git's reads alone. */
const FOUND_ONCE: readonly Under[] = [
  { fate: "dropped since", held: "as the part its record names" },
  { fate: "dropped since", held: "as the version its repair moved onto" },
  { fate: "withdrawn since", held: "as a version no record names" },
].map((found) => ({ ...found, behind: "no task", depth: "right under it" }) as Under);

it.each(RIGORS)(
  "never moves an approval at the %s rigor onto work that no longer goes in when any one of git's reads fails, in every bounded case",
  async (rigor) => {
    const project = host();
    const { newest } = branches(project);
    const service = world(project.home, { main: newest });
    const at = commits(
      project,
      FOUND_ONCE.flatMap((_, n) => [
        { name: `task-${n}-1-first` },
        { name: `task-${n}-1-approved`, under: `task-${n}-1-first` },
        { name: `task-${n}-0-first`, under: `task-${n}-1-approved` },
        { name: `task-${n}-0-approved`, under: `task-${n}-0-first` },
      ]),
    );
    const moved: string[] = [];
    const skipped: string[] = [];
    const failed = new Set<string>();
    for (const [n, item] of FOUND_ONCE.entries()) {
      stack(service, n, item, at);
      own(service.tasks, service.dir, n, rigor);
      const accepts = async (fails?: string) => {
        // A checkout already at the branch's tip fetches nothing, so each declaration starts without it.
        run(project.home, "update-ref", "-d", "refs/remotes/origin/main");
        Object.assign(reads, { made: [], fails });
        return (await declared(service, n, rigor, at(`task-${n}-0-approved`))).covers;
      };
      if (await accepts()) moved.push(`${item.held}: no read failed`);
      for (const read of new Set(reads.made)) {
        failed.add(read.split(" ")[0] ?? "");
        const accepted = await accepts(read);
        if (!reads.made.includes(read)) skipped.push(`${item.held}: ${read}`);
        if (!accepted) continue;
        moved.push(`${item.held}: ${read}`);
        // An approval once moved covers this version whatever is declared after.
        break;
      }
    }
    Object.assign(reads, { made: [], fails: undefined });
    expect(moved).toEqual([]);
    expect(skipped).toEqual([]);
    // The branch's own tip, each version's range and the nearest of what it holds.
    expect([...failed]).toEqual(expect.arrayContaining(["fetch", "rev-list", "merge-base"]));
  },
);

/** Where an approval given on a request of the change's own merges it, whatever request it opened since. */
const OWN_REQUESTS: Partial<Record<keyof typeof REQUESTS, string>> = {
  "a pull request into main": "main",
  "a pull request into a release branch": RELEASE,
  "a reviewed release request, before one into main": RELEASE,
  "a reviewed request into main, before a release one": "main",
  // No row keeps the approved request, so nothing says where it goes.
  "a release request, before one into main": "nowhere known",
  "a request into main, before a release one": "nowhere known",
};

it("keeps an ordinary approval only on commits of the branch its own request merges into, in every bounded case", async () => {
  const project = host();
  const at = branches(project);
  const service = world(project.home, { main: at.newest, [RELEASE]: at.release });
  const cases = names(OWN_REQUESTS).flatMap((request) =>
    (
      [
        ["main's newest commit", "main", at.newest],
        ["an older commit of main", "main", at.older],
        ["the release branch's newest commit", RELEASE, at.release],
      ] as const
    ).map(([base, of, commit]) => ({ request, base, of, commit })),
  );
  const wrong: string[] = [];
  for (const [n, { request, base, of, commit }] of cases.entries()) {
    own(service.tasks, service.dir, n, "standard", undefined, REQUESTS[request]);
    const { covers, answer } = await declared(service, n, "standard", commit);
    const expected = OWN_REQUESTS[request] === of;
    if (covers !== expected || answer.includes(REFUSED.standard) === expected)
      wrong.push(
        `${request}, onto ${base}: expected ${expected ? "kept" : "refused"}, got ${answer.split("\n")[0]}`,
      );
  }
  expect(wrong.slice(0, 5)).toEqual([]);
  expect(cases).toHaveLength(18);
});
