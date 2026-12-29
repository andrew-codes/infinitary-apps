/** Shared model-free host wiring for replay and developer evaluations. */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { CrewSupervisor } from "../../src/core/orchestrator/crewSupervisor.ts";
import type { CrewSupervisorOptions } from "../../src/core/orchestrator/crewSupervisorOptions.ts";
import {
  FirstmateAgent,
  type FirstmateAgentOptions,
} from "../../src/core/orchestrator/firstmateAgent.ts";
import type { HostChildProcess, HostChildSpawner } from "../../src/core/host.ts";
import type { AppPaths } from "../../src/core/paths.ts";
import { Runbooks } from "../../src/core/runbooks/runbooks.ts";
import type { WorkspaceService } from "../../src/core/workspace/workspaceService.ts";
import { REPO_ROOT } from "../moduleRunner.ts";

/** The app bundle's runbooks folder, the root services.ts reads from the self-source location. */
export const BUNDLED_RUNBOOKS = join(REPO_ROOT, "resources", "runbooks");

export function isolatedWorkspace(paths: AppPaths, allowReplayMerge = false): WorkspaceService {
  return {
    createTaskWorktree: async (taskId: string) => ({
      taskId,
      cwd: allowReplayMerge ? join(paths.worktreesDir, taskId) : paths.defaultWorkspaceDir,
      branch: `fm/task-${taskId}`,
      repoDir: paths.defaultWorkspaceDir,
    }),
    removeTaskWorktree: async () => {},
    retireTaskWorktree: async () => ({ outcome: "removed" as const, kept: null }),
    listWorktreeDirs: () => [] as string[],
    workspaceAt: async () => null,
    removeEmptyWorktreeDir: async () => false,
    landTaskWork: async () => {
      if (!allowReplayMerge) throw new Error("Merge is disconnected in evaluations");
      return { mode: "fast-forward" as const };
    },
    taskWorkStatus: async () => ({ dirty: false, unlandedCommits: 0 }),
    ensureDefaultRepo: async () => paths.defaultWorkspaceDir,
    installDependencies: async () => ({ outcome: "skipped" as const }),
    listTaskBranches: async () => [] as { branch: string; taskId: string }[],
    // A review of recorded work reads a version no git here holds: one fixed per branch, with
    // nothing read from it, so a recorded review_of starts its review as the live host would.
    branchHead: async (dir: string, branch: string) =>
      createHash("sha1").update(`${dir}\0${branch}`).digest("hex"),
    // A start from kept work (`branch_from`, a retried start) reads its version the same way.
    baseAt: async (dir: string, ref: string) => ({
      sha: createHash("sha1").update(`${dir}\0${ref}`).digest("hex"),
      ref,
      fetch: "none" as const,
    }),
    approvedBaseAt: async (_dir: string, head: string, branch: string) => ({
      sha: head,
      ref: branch,
      fetch: "none" as const,
    }),
    // The stand-in project holds no commit, which a runbook naming `files` reads as a new project.
    projectFileNames: async () => [],
    taskReviewBase: async () => undefined,
    builtOnAt: async () => undefined,
    reviewChangedFiles: async () => null,
    reviewChangeReading: async () => null,
    filesTree: async () => null,
    commitsUnder: async () => [],
    changeLines: async () => null,
    sinceRead: async () => null,
    workingReviewBase: async () => "main",
  } as unknown as WorkspaceService;
}

/**
 * A program's script, never run (INF-799 piece 3): a script's parts are
 * crewmates that neither a replay's recording nor an evaluation's approved
 * run holds turns for, so running it would only add turns nobody recorded or
 * approved, and the script is a model's own code, which the program
 * process's realm does not fence off from the signed-in runner's files and
 * environment. This process takes the script and answers nothing, so a
 * `start_program` files and starts its program as the live host would, and
 * no part is filed.
 */
export const unplayedProgram: HostChildSpawner = {
  spawn: (): HostChildProcess => {
    const exits: ((code: number | null) => void)[] = [];
    let ended = false;
    return {
      pid: undefined,
      postMessage: () => {},
      onMessage: () => {},
      onExit: (listener) => {
        exits.push(listener);
      },
      kill: () => {
        if (ended) return;
        ended = true;
        for (const listener of exits) listener(null);
      },
    };
  },
};

export function wireIsolatedHost(
  crew: CrewSupervisorOptions,
  seat: Omit<FirstmateAgentOptions, "supervisor">,
): { supervisor: CrewSupervisor; firstmate: FirstmateAgent } {
  // The guidance the app serves: the bundled runbooks under this host's own switches,
  // never the built-in copy a first mate or crew without runbooks falls back to.
  const runbooks = new Runbooks(BUNDLED_RUNBOOKS, seat.settings);
  const supervisor = new CrewSupervisor({ ...crew, runbooks });
  // The answer-delivery check only observes here: a replayed or evaluated turn
  // is never given a retry or a notice it did not record.
  return {
    supervisor,
    firstmate: new FirstmateAgent({ ...seat, runbooks, answerDelivery: "observe", supervisor }),
  };
}
