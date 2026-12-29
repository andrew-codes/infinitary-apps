import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "../../src/core/storage/db";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { scratchDir } from "../helpers/scratchDirs";
import { seedDelivery } from "../helpers/taskDelivery";
import { BRANCH, CHANGES, HEAD, REPO, RUNNING } from "./batchPanelFixtures";
import { seedGitHubSignIn, seedRepo, startGitHubStub } from "./githubStub";
import { launchApp, SHORT_TICK } from "./launch";
import { seedHostedOrigins, seedProject } from "./projectSeed";

/**
 * The batched project batch-panel-controls.spec.ts, batch-panel-restart.spec.ts and
 * batch-start-from-fit.spec.ts launch on.
 */

/** A pull request stacked on another branch (`launchChecking`'s `stacked`). */
export const STACKED_TITLE = "feat(parser): read the units beside each date";
/** The change of an open task with no approval yet, whose branch a pull request is stacked on. */
export const DATES_TITLE = "feat(parser): read dates written with month names";
/** Two changes that write the legend change's file another way (`launchChecking`'s `clashing`). */
export const CLASHING = {
  colors: "feat(chart): color the legend by sensor",
  order: "feat(chart): sort the legend by name",
} as const;
/** A check run a concurrency group holds, as a test repository's run read (docs/forge.md, "The check watch"). */
export const QUEUED = (createdAt: number) => ({
  name: "unit-tests",
  status: "pending",
  conclusion: null,
  started_at: new Date(createdAt).toISOString(),
});

/**
 * A batched project with a 3-hour gap whose batch #31 of two changes runs its checks, and one
 * more change waiting in line; launched against a disposable GitHub serving the batch's pull
 * request with its checks still running. Each change is a real commit on its own branch, so the
 * app's own combine and push can form the next batch. `paused` instead has no batch open and all
 * three changes waiting with new batches paused, with Chromium's routed pointer for real presses.
 * With `part`, a fourth change waits too, built on another approved change whose task is still
 * open but out of line, as one sent back from its batch is while it is rebuilt. With `stacked`,
 * a fourth change waits ahead of the others: a pull request stacked on the parser change's branch
 * (`"parser"`), or on the branch of a dates task that is open and not approved yet, so no change in
 * line has that branch (`"dates"`). With `clashing`, two more changes wait behind the others, each
 * clashing with the legend change and with each other. With `held`, git waits at the merge of the
 * legend file each time one of those two is tried, until the test calls `letTry` for that change.
 */
export async function launchChecking({
  paused = false,
  part = false,
  stacked,
  queued = false,
  moved = false,
  clashing = false,
  held = false,
}: {
  paused?: boolean;
  part?: boolean;
  stacked?: "parser" | "dates";
  clashing?: boolean;
  held?: boolean;
  /** The legend change's crewmate pushed another commit after its approval. */
  moved?: boolean;
  /** The batch's unit tests have waited 40 minutes in its CI's queue and not started. */
  queued?: boolean;
} = {}) {
  const userDataDir = scratchDir("infinitary-batch-controls-");
  const { repoDir, branchHead } = seedRepo(userDataDir);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", repoDir, ...args], { stdio: "pipe" });
  const heads = {} as Record<"parser" | "export" | "legend", string>;
  for (const id of ["parser", "export", "legend"] as const) {
    git("checkout", "--quiet", "-b", `inf/${id}`, "main");
    writeFileSync(join(repoDir, `${id}.txt`), `${CHANGES[id]}\n`);
    git("add", `${id}.txt`);
    git("commit", "--quiet", "-m", CHANGES[id]);
    heads[id] = branchHead(`inf/${id}`);
    if (moved && id === "legend")
      git("commit", "--quiet", "--allow-empty", "-m", "test(chart): try a longer legend");
    git("checkout", "--quiet", "main");
  }
  const holds = join(userDataDir, "held-tries");
  if (held) {
    mkdirSync(holds);
    // e2e-fixture: input -- git holds each clashing change's try until the journey lets it go on.
    for (const id of ["colors", "order"]) writeFileSync(join(holds, id), "");
    const driver = join(userDataDir, "held-merge.sh");
    // e2e-fixture: input -- the merge driver git runs for the clashing file.
    writeFileSync(
      driver,
      `#!/bin/sh
if grep -q "${CLASHING.colors}" "$3"; then id=colors; else id=order; fi
while [ -e "${holds}/$id" ]; do sleep 0.05; done
exec git merge-file "$1" "$2" "$3"
`,
      { mode: 0o755 },
    );
    git("config", "merge.held.driver", `"${driver}" %A %O %B`);
    // e2e-fixture: input -- the project's own record of which file that driver merges.
    writeFileSync(join(repoDir, ".git", "info", "attributes"), "legend.txt merge=held\n");
  }
  /** Git goes on with the try of a change `held` holds. */
  // e2e-fixture: input -- git goes on once the change's file is gone.
  const letTry = (id: keyof typeof CLASHING) => rmSync(join(holds, id));
  const github = await startGitHubStub();
  github.serveNumbered({ number: 31, branch: BRANCH, title: "Batch of 2 changes", headSha: HEAD });
  // #31's branch was pushed before this copy was made; every later branch is the app's own push.
  github.headOf((branch) => (branch === BRANCH ? HEAD : branchHead(branch)));
  // The batch's unit tests run as workflow run 7, which its pull request started on its branch.
  github.setChecks(
    queued
      ? // GitHub sets a check run's started_at when it is created, even while it waits.
        [QUEUED(Date.now() - 40 * 60_000)].map((check) => ({ ...check, run: 7, branch: BRANCH }))
      : RUNNING.map((check) => ({ ...check, run: 7, branch: BRANCH })),
  );
  seedGitHubSignIn(userDataDir);
  const db = openDatabase(userDataDir);
  seedProject(db, {
    id: REPO,
    path: repoDir,
    name: "meterlab",
    setupKind: "clone",
    origin: "https://github.com/o/meterlab.git",
    runsOn: null,
    delivery: "queue-pr",
    rigor: "quick",
  });
  db.prepare("UPDATE repos SET batch_gap_minutes = 180 WHERE id = ?").run(REPO);
  seedHostedOrigins(db, userDataDir);
  const tasks = new TaskService({ db, strict: true });
  const now = Date.now();
  const ids = ["parser", "export", "legend"] as const;
  const keys = {} as Record<(typeof ids)[number], string> & {
    base?: string;
    axis?: string;
    units?: string;
    dates?: string;
  };
  for (const id of ids) {
    keys[id] = seedTask(tasks, {
      id: `t-${id}`,
      title: CHANGES[id],
      repoId: REPO,
      repoDir,
      branch: `inf/${id}`,
      status: "idle",
      startPolicy: "on-request",
    }).key;
    // The captain's merge click kept each change's approval at its version.
    seedDelivery(tasks, `t-${id}`, {
      mergeAuthorization: {
        version: 1,
        id: `approval-${id}`,
        generation: 1,
        issuer: "captain",
        at: now - 3 * 60 * 60_000,
        card: { id: `card-${id}`, offerId: `offer-${id}`, actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: `inf/${id}`,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: heads[id],
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
  }
  const change = (id: (typeof ids)[number]) => ({
    taskId: `t-${id}`,
    branch: `inf/${id}`,
    head: heads[id],
    title: CHANGES[id],
    body: "",
    at: now - 3 * 60 * 60_000,
  });
  const parts = [];
  const ahead = [];
  if (part) {
    git("checkout", "--quiet", "-b", "inf/axis", "main");
    writeFileSync(join(repoDir, "axis.txt"), `${CHANGES.axis}\n`);
    git("add", "axis.txt");
    git("commit", "--quiet", "-m", CHANGES.axis);
    git("checkout", "--quiet", "main");
    keys.base = seedTask(tasks, {
      id: "t-base",
      title: "feat(chart): draw the time axis",
      repoId: REPO,
      repoDir,
      branch: "inf/base",
      status: "idle",
      startPolicy: "on-request",
    }).key;
    keys.axis = seedTask(tasks, {
      id: "t-axis",
      title: CHANGES.axis,
      repoId: REPO,
      repoDir,
      branch: "inf/axis",
      status: "idle",
      startPolicy: "on-request",
    }).key;
    // Approved at this version, as the base's own approval stands while it is rebuilt.
    seedDelivery(tasks, "t-axis", {
      mergeAuthorization: {
        version: 1,
        id: "approval-axis",
        generation: 1,
        issuer: "captain",
        at: now - 2 * 60 * 60_000,
        card: { id: "card-axis", offerId: "offer-axis", actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: "inf/axis",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: branchHead("inf/axis"),
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
    parts.push({
      taskId: "t-axis",
      branch: "inf/axis",
      head: branchHead("inf/axis"),
      title: CHANGES.axis,
      body: "",
      at: now - 2 * 60 * 60_000,
      after: "t-base",
      base: "inf/base",
    });
  }
  for (const id of clashing ? (["colors", "order"] as const) : []) {
    git("checkout", "--quiet", "-b", `inf/${id}`, "main");
    writeFileSync(join(repoDir, "legend.txt"), `${CLASHING[id]}\n`);
    git("add", "legend.txt");
    git("commit", "--quiet", "-m", CLASHING[id]);
    git("checkout", "--quiet", "main");
    const [head, at] = [branchHead(`inf/${id}`), now - 60 * 60_000];
    seedTask(tasks, {
      id: `t-${id}`,
      title: CLASHING[id],
      repoId: REPO,
      repoDir,
      branch: `inf/${id}`,
      status: "idle",
      startPolicy: "on-request",
    });
    seedDelivery(tasks, `t-${id}`, {
      mergeAuthorization: {
        version: 1,
        id: `approval-${id}`,
        generation: 1,
        issuer: "captain",
        at,
        card: { id: `card-${id}`, offerId: `offer-${id}`, actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: `inf/${id}`,
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: head,
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
    parts.push({ taskId: `t-${id}`, branch: `inf/${id}`, head, title: CLASHING[id], body: "", at });
  }
  if (stacked === "dates") {
    git("checkout", "--quiet", "-b", "inf/dates", "main");
    writeFileSync(join(repoDir, "dates.txt"), `${DATES_TITLE}\n`);
    git("add", "dates.txt");
    git("commit", "--quiet", "-m", DATES_TITLE);
    git("checkout", "--quiet", "main");
    keys.dates = seedTask(tasks, {
      id: "t-dates",
      title: DATES_TITLE,
      repoId: REPO,
      repoDir,
      branch: "inf/dates",
      status: "idle",
      startPolicy: "on-request",
    }).key;
  }
  if (stacked) {
    // A pull request of its own whose base is that branch, built on its commit, and approved an
    // hour before the parser change, so it stands ahead of it in line.
    git("checkout", "--quiet", "-b", "inf/units", `inf/${stacked}`);
    writeFileSync(join(repoDir, "units.txt"), `${STACKED_TITLE}\n`);
    git("add", "units.txt");
    git("commit", "--quiet", "-m", STACKED_TITLE);
    git("checkout", "--quiet", "main");
    const head = branchHead("inf/units");
    const at = now - 4 * 60 * 60_000;
    keys.units = seedTask(tasks, {
      id: "t-units",
      title: STACKED_TITLE,
      repoId: REPO,
      repoDir,
      branch: "inf/units",
      status: "idle",
      startPolicy: "on-request",
    }).key;
    seedDelivery(tasks, "t-units", {
      mergeAuthorization: {
        version: 1,
        id: "approval-units",
        generation: 1,
        issuer: "captain",
        at,
        card: { id: "card-units", offerId: "offer-units", actionId: "merge" },
        target: {
          repoId: REPO,
          host: "github.com",
          owner: "o",
          name: "meterlab",
          branch: "inf/units",
          delivery: "direct-pr",
          method: "squash",
        },
        approvedHead: head,
        lineage: [],
        proceedWithOpen: false,
        status: "standing",
      },
    });
    // The line keeps approval order, so the earlier approval stands first.
    ahead.push({
      taskId: "t-units",
      branch: "inf/units",
      head,
      title: STACKED_TITLE,
      body: "",
      at,
      base: `inf/${stacked}`,
    });
  }
  new RepoRegistry(db, userDataDir).recordBatch(
    REPO,
    paused
      ? {
          line: [...ahead, ...ids.map(change), ...parts],
          formed: now - 41 * 60_000,
          paused: { at: now - 105 * 60_000 },
          receipts: [],
          leftOut: [],
        }
      : {
          line: [change("legend")],
          open: {
            branch: BRANCH,
            base: "0000000000000000000000000000000000000000",
            head: HEAD,
            since: now - 41 * 60_000,
            number: 31,
            url: "https://github.com/o/meterlab/pull/31",
            members: [
              { ...change("parser"), commit: "a".repeat(40) },
              { ...change("export"), commit: HEAD },
            ],
          },
          formed: now - 41 * 60_000,
          receipts: [],
          leftOut: [],
        },
  );
  db.close();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    gpuBenchmarking: paused,
    env: { ...github.env, ...SHORT_TICK },
  });
  return { launched, github, keys, userDataDir, repoDir, letTry };
}
