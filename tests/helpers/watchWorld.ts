import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import type { Forge } from "../../src/core/forge/forge";
import { HostCalls } from "../../src/core/forge/hostCalls";
import { createChangeDelivery } from "../../src/core/orchestrator/changeDelivery";
import { ChangePresentations } from "../../src/core/orchestrator/changePresentations";
import { CheckWatcher } from "../../src/core/orchestrator/checkWatch";
import { RunWatcher } from "../../src/core/orchestrator/runWatch";
import type { TypedWake } from "../../src/core/orchestrator/wakes";
import { WatchGate } from "../../src/core/orchestrator/watchGate";
import { WatchRound } from "../../src/core/orchestrator/watchRound";
import { WorkflowEvidenceService } from "../../src/core/orchestrator/workflowEvidence";
import { InboxStore } from "../../src/core/storage/inboxStore";
import { seedTask } from "../../src/core/tasks/seedTask";
import { TaskService } from "../../src/core/tasks/taskService";
import { RepoRegistry } from "../../src/core/workspace/repoRegistry";
import { seedProject } from "../../src/core/workspace/seedProject";
import type { ChangeRequestKind } from "../../src/shared/forgeKinds";
import { freshDatabase } from "./database";
import { scratchDir } from "./scratchDirs";
import { seedDelivery } from "./taskDelivery";
import {
  CREATED,
  OWNER,
  PROJECT,
  type WatchedJob,
  type WatchedRunFixture,
  watchedGitHub,
  watchedRun,
} from "./watchedGitHub";

export const MINUTE = 60_000;
export const START = Date.parse("2026-12-25T21:20:00Z");
const ID = "infinitary-meter";
export const FIRST_RUN = 51_849_000_000;
export const FIRST_JOB = 160_298_000_000;
export const FIRST_PULL = 2_101;
/** The project the fork `OWNER` holds was made from. */
export const UPSTREAM = "acme-upstream";

const JOB_START = CREATED;
const JOB_END = "2026-12-25T21:19:22Z";

export const unitTests = (id: number, over: Partial<WatchedJob> = {}): WatchedJob => ({
  id,
  name: "unit-tests",
  status: "in_progress",
  conclusion: null,
  started: JOB_START,
  completed: null,
  ...over,
});
export const ended = (conclusion: string, failedStep?: string): Partial<WatchedJob> => ({
  status: "completed",
  conclusion,
  completed: JOB_END,
  ...(failedStep ? { failedStep } : {}),
});

/**
 * The run watch and the check watch as the app wires them - their round, the
 * gate that paces it, the host's count and the forge client - over a scratch
 * record and a stand-in GitHub, or the `forge` given.
 *
 * One task per run, each with a run watch on it and a check watch on its
 * version: a pushed branch's, or with `pulls` its own pull request's. With
 * `upstream` the last task publishes to the project the fork was made from.
 */
export function watchWorld(
  count: number,
  options: {
    runsATask?: number;
    since?: number;
    pulls?: true;
    upstream?: true;
    /** Another host in GitHub's place, for run watches alone. */
    forge?: (
      runs: readonly WatchedRunFixture[],
      hearing: (kind: ChangeRequestKind, base: string, fetcher: typeof fetch) => typeof fetch,
      now: () => number,
    ) => Forge;
    /** What a woken crewmate's turn does while the wake is being sent. */
    onWake?: () => Promise<void>;
  } = {},
) {
  const perTask = options.runsATask ?? 1;
  const since = options.since ?? START - 5 * MINUTE;
  const db = freshDatabase();
  let now = START;
  const home = scratchDir("infinitary-watch-round-");
  const repos = new RepoRegistry(db, join(home, "fleet"), {});
  const tasks = new TaskService({ db, repos, strict: true, now: () => now });
  const dir = join(home, PROJECT);
  mkdirSync(dir, { recursive: true });
  seedProject(db, {
    id: ID,
    name: PROJECT,
    path: dir,
    origin: `https://github.com/${OWNER}/${PROJECT}.git`,
    delivery: "queue-pr",
  });
  const runs: WatchedRunFixture[] = [];
  const taskIds: string[] = [];
  for (let n = 0; n < count; n++) {
    const id = `w${`${n}`.padStart(7, "0")}`;
    const branch = `inf/watched-${n}`;
    const head = `${n + 1}`.padStart(40, "c");
    taskIds.push(id);
    seedTask(tasks, {
      id,
      title: `Watch run ${n}`,
      status: "idle",
      repoId: ID,
      branch,
      worktreeDir: dir,
    });
    tasks.turns.markIdle(id, { at: since });
    const own = Array.from({ length: perTask }, (_, at) =>
      watchedRun(FIRST_RUN + n * perTask + at, {
        head,
        branch,
        workflow: 1 + at,
        ...(options.pulls ? { pull: FIRST_PULL + n, event: "pull_request" } : {}),
        jobs: [unitTests(FIRST_JOB + n * perTask + at)],
      }),
    );
    runs.push(...own);
    seedDelivery(tasks, id, {
      headSha: head,
      ...(options.pulls
        ? {
            prNumber: FIRST_PULL + n,
            prUrl: `https://github.com/${OWNER}/${PROJECT}/pull/${FIRST_PULL + n}`,
          }
        : {
            changeLabel: branch,
            prUrl: `https://github.com/${OWNER}/${PROJECT}/compare/${branch}`,
          }),
      ...(options.upstream && n === count - 1
        ? { publicationOrigin: `https://github.com/${UPSTREAM}/${PROJECT}.git` }
        : {}),
      ci: "pending",
      ciAt: since,
      ...(options.forge ? {} : { ciWatch: { head, since, nextAt: START, tries: 0 } }),
      runWatches: own.map((run) => ({
        runId: run.id,
        name: "ci",
        attempt: 1,
        since,
        nextAt: START,
        failureSeen: false,
      })),
    });
  }
  const calls = new HostCalls({ now: () => now, log: () => {} });
  const signIn = () => "acme-sign-in";
  const hearing = (fetcher: typeof fetch) =>
    calls.hearing("github", signIn, "https://api.github.com", fetcher);
  const github = watchedGitHub(() => runs, OWNER, hearing);
  const upstream = watchedGitHub(() => runs, UPSTREAM, hearing);
  const watched =
    options.forge?.(
      runs,
      (kind, base, fetcher) => calls.hearing(kind, signIn, base, fetcher),
      () => now,
    ) ?? github.forge;
  for (const forge of [watched, upstream.forge] as Forge[]) forge.signInKey = signIn;
  const forgeFor = (repo?: { origin?: string | null }) =>
    repo?.origin?.includes(UPSTREAM) ? upstream.forge : watched;
  const delivery = createChangeDelivery({
    tasks,
    repos,
    forgeFor,
    presentations: new ChangePresentations({
      tasks,
      mediaDir: () => join(home, "media"),
      head: async () => "",
    }),
    validateRange: async () => {},
    now: () => now,
    proofDir: (taskId) => join(home, "proof", taskId),
  });
  const evidence = new WorkflowEvidenceService({ tasks, repos, forgeFor, now: () => now });
  const round = new WatchRound(
    {
      runPlace: (taskId) => evidence.runPlace(taskId),
      changePlace: (taskId) => delivery.checks.changePlace(taskId),
      readRun: (taskId, runId) => evidence.readWatched(taskId, runId),
    },
    new WatchGate(calls),
  );
  const inbox = new InboxStore(db, { now: () => now });
  const wakes = new Map<string, TypedWake["facts"][]>();
  const steer = async (taskId: string, wake: TypedWake) => {
    wakes.set(taskId, [...(wakes.get(taskId) ?? []), wake.facts]);
    if (wake.once) inbox.enqueueSteerOnce(taskId, { ...wake, once: wake.once });
    await options.onWake?.();
  };
  const runWatcher = new RunWatcher({
    tasks,
    inbox,
    steer,
    read: (taskId, runId) => evidence.readWatched(taskId, runId),
    othersRunning: (taskId, own, at) => delivery.checks.othersRunning(taskId, own, at),
    ask: (due, at) => round.askRuns(due, at),
    joins: (taskId, at) => round.runsJoin(taskId, at),
  });
  const checkWatcher = new CheckWatcher({
    tasks,
    inbox,
    steer,
    read: (taskId, afterTurn, asked) =>
      delivery.checks.readWatched(taskId, afterTurn, round, asked),
    othersRunning: (taskId, own, at) => delivery.checks.othersRunning(taskId, own, at),
    ask: (due) => round.askVersions(due),
    joins: (taskId, at) => round.changeJoins(taskId, at),
    held: (taskId, at) => round.changeHeld(taskId, at),
  });
  return {
    ...github,
    upstream,
    runs,
    taskIds,
    tasks,
    /** The wakes a task got of one kind, in order. */
    woken: (taskId: string, kind: "run-watch" | "checks-settled") =>
      (wakes.get(taskId) ?? []).filter((facts) => facts?.kind === kind),
    /** One look at `at`, by the clock that brings the rounds or by the minute's tick. */
    look: async (at: number, by: "rounds" | "tick" = "rounds") => {
      now = at;
      vi.setSystemTime(now);
      await Promise.all([
        checkWatcher.poll(now, by === "rounds" ? "standing" : undefined),
        runWatcher.poll(now),
      ]);
    },
    /** One pass `minute` minutes in, and the requests it made. */
    tick: async (minute: number) => {
      now = START + minute * MINUTE;
      vi.setSystemTime(now);
      const from = github.requests.length;
      await Promise.all([checkWatcher.poll(now), runWatcher.poll(now)]);
      return github.requests.slice(from);
    },
  };
}

export type State = "queued" | "running" | "failing" | "passed" | "failed" | "cancelled";
export const GOING: readonly State[] = ["queued", "running", "failing"];
export const ENDED: readonly State[] = ["passed", "failed", "cancelled"];
export const STEP = "Run the unit tests";

/** Moves a run to `state`; one that goes on after a failure is GitHub's next attempt of it. */
export function move(run: WatchedRunFixture, state: State, minute: number) {
  const [job] = run.jobs as [WatchedJob];
  if (job.conclusion === "failure" && (state === "queued" || state === "running")) {
    run.attempt += 1;
    run.started = new Date(START + minute * MINUTE).toISOString();
  }
  run.updated = new Date(START + minute * MINUTE).toISOString();
  run.status = state === "queued" ? "queued" : ENDED.includes(state) ? "completed" : "in_progress";
  run.conclusion =
    state === "passed"
      ? "success"
      : state === "failed"
        ? "failure"
        : state === "cancelled"
          ? "cancelled"
          : null;
  const was: Record<State, Partial<WatchedJob>> = {
    queued: { status: "queued" },
    running: { status: "in_progress" },
    failing: ended("failure", STEP),
    passed: ended("success"),
    failed: ended("failure", STEP),
    cancelled: ended("cancelled"),
  };
  run.jobs = [unitTests(FIRST_JOB + run.id - FIRST_RUN + run.attempt * 1_000_000, was[state])];
}
