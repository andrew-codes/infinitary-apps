import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { contributionOriginMatches } from "@shared/contributions";
import type { FolderRefreshRefusal } from "@shared/folderRefresh";
import type { KnownForgeHost } from "@shared/forge";
import { forgeOf } from "@shared/forge";
import * as m from "@shared/i18n/messages.generated";
import { type SaidPart, saidLine, saidPart } from "@shared/i18n/said";
import type { ProjectFileChange, ProjectSettingChange } from "@shared/projectFiles";
import { cutText } from "@shared/textCut";
import { COMMITS_UNDER_READ, type SinceRead } from "@shared/work";
import type { OwnEarlierAt } from "@shared/workCopies";
import { retireCopy } from "../computers/copies";
import { homeCopies } from "../computers/homeCopies";
import { hostEnv } from "../hostEnv";
import type { AppPaths } from "../paths";
import { processRoots } from "../placed/processRoots";
import { projectFolderChanges } from "../projectFiles/readFolder";
import { removeUnlocking, renameUnlocking } from "../removePastRefusals";
import { atUtilityQos } from "../utilityQos";
import {
  defaultBranchName,
  isAncestor,
  readChangeReading,
  resolveCommit,
  reviewDiffBase,
} from "./changeReading";
import { CLONE_SETTINGS_FOLDER } from "./cloneSettings";
import { forgeAuthRequired } from "./forgeAuth";
import {
  APP_GIT_EMAIL,
  APP_GIT_NAME,
  git,
  gitFailure,
  inheritWorktreeRemotes,
  nearestAncestor,
  REMOTE_TIMEOUT_MS,
  readFilesTree,
  releaseTaskRemote,
  taskRemoteName,
} from "./git";
import { saveKeptCommit } from "./keptSave";
import { batchCountBase, countChangeLines, type LineTotals } from "./lineCount";
import { linkOutOf, NODE_MODULES_LEADS_OUT } from "./linkOut";
import {
  headLandedIn,
  type LocalLanding,
  landBesideFolder,
  landInFolder,
  landInTurn,
  landingBranch,
} from "./localLand";
import { type FolderStartReading, ManagedCheckout } from "./managedCheckout";
import { clearOtherFormat, initRepository, type ObjectFormat } from "./objectFormat";
import { PNPM_NOT_FOUND, type PnpmCommand, pnpmCommand } from "./pnpmCommand";
import { ProjectFilesHeads } from "./projectFilesHeads";
import { readBranchHead, readSince } from "./reviewRevision";
import { MergeSigner } from "./signedMerge";
import { type ApprovedVersion, stackedBase } from "./stackedBase";
import {
  branchForWorktree,
  leftoverBranchReading,
  type MovingTaskBranch,
  markTaskBranch,
  nameTaskBranch,
  type TaskBranchStem,
  takeLeftoverBranch,
  taskBranches,
  taskOfBranch,
} from "./taskBranches";
import {
  bindCloneRemote,
  bringTaskBranch,
  checkOutClone,
  forgetTaskClone,
  giveToClone,
  makeTaskClone,
  repositoryAt,
  syncTaskClone,
} from "./taskClone";
import { taskCloneAt } from "./taskCloneFile";
import { trackedIntegrationRefs } from "./trackedIntegrationRefs";
import {
  assertCheckoutRoot,
  countCommits,
  type UnmergedWork,
  unmergedWork,
  workTips,
  worktreeTree,
} from "./unmergedWork";
import {
  type KeptWork,
  keptRefFor,
  keptRefsFor,
  OLDER_SEEDED_REF,
  SEEDED_REF,
} from "./workspaceRefs";
import { isMatchingWorktree, pruneWorktrees, worktreePlace } from "./worktreePlace";
import {
  copyToTakeBack,
  dropHandoverMark,
  finishIndex,
  WorktreePool,
  type WorktreePoolOptions,
} from "./worktreePool";
import { WorktreeSeeds, type WorktreeSeedsOptions } from "./worktreeSeeds";

const execFileAsync = promisify(execFile);

/**
 * The work substrate (decision D-8): crewmates operate on git repos,
 * worktree per task. Repo-less tasks land in the app-managed default
 * local-only repo (git init on first use), so every crewmate has a real,
 * versioned cwd. Phase 3 adds the user-registered repo registry on top.
 */

export type TaskWorkspace = {
  taskId: string;
  cwd: string;
  branch: string;
  repoDir: string;
  /** How a dispatch got this tree; absent on a tree that was already there. */
  acquired?: WorktreeAcquisition;
};

/**
 * The commit a task's branch starts at (captain's board answer, 2026-09-23:
 * "fetch the default branch at dispatch"): the repository's default branch,
 * refreshed from `origin` first. `fetch` says whether that refresh ran and
 * worked; a failed one never fails the dispatch - the task starts from what
 * this machine last saw. A repository without `origin` starts from its own
 * checked-out commit, as before.
 */
/** What a change adds and deletes in text lines, against the commit it was read from. */
export type ChangeLineCount = {
  base: string;
  /** Lines in files the project does not mark generated. */
  added: number;
  deleted: number;
  /** Lines in files `.gitattributes` marks `linguist-generated`; absent when none changed. */
  generated?: LineTotals;
  /** What the change does under `.infinitary/`, for the merge card's line (docs/project-files.md). */
  projectFiles?: ProjectFileChange[];
  /** What it does to each setting `settings.json` sets, when it changes that file. */
  projectSettings?: ProjectSettingChange[];
};

export type DispatchBase = {
  sha: string;
  /** What the commit was read from: `origin/main`, `main`, or `HEAD`. */
  ref: string;
  fetch: "fetched" | "failed" | "none";
  fetchError?: string;
};

/** A warm tree from the pool, or a new one; with the base and the time it took. */
export type WorktreeAcquisition = {
  source: "pool" | "new";
  base: DispatchBase;
  ms: number;
};

/**
 * How a commissioned worktree got its dependencies (interaction P0, WI-7):
 * from the shared pnpm store alone, from the network after the offline
 * attempt missed, not at all because the repo has no pnpm lockfile, or a
 * failure the crewmate can still recover from itself.
 */
export type DependencyInstall =
  | { outcome: "skipped" }
  | { outcome: "offline" | "online"; ms: number }
  | { outcome: "failed"; ms: number; error: string };

/**
 * The folders a workspace keeps working copies in: the app's own here, and
 * a computer that runs work's own there (`../helper/workingCopies.ts`).
 */
export type WorkspacePaths = Pick<
  AppPaths,
  "worktreesDir" | "worktreeTrashDir" | "worktreePoolDir" | "defaultWorkspaceDir"
> &
  Partial<Pick<AppPaths, "worktreeSeedsDir">>;

export type WorkspaceServiceOptions = {
  /** The pnpm executable; tests point it at a stub. */
  pnpm?: string;
  /** The search path an install finds pnpm or corepack on and runs with; the host's unless a test names one. */
  searchPath?: string;
  /** Bound on one install attempt. */
  installTimeoutMs?: number;
  /** Deletes a retired tree in the background; tests hold it to observe the order. */
  deleteTree?: (dir: string) => Promise<void>;
  /** The warm worktree pool's limits; false turns pooling off (every tree is new and deleted). */
  pool?: WorktreePoolOptions | false;
  seeds?: WorktreeSeedsOptions;
  /** Bound on the dispatch-time fetch of the branch work starts from. */
  fetchTimeoutMs?: number;
  /** How long a local merge waits for a git lock another program holds. */
  heldLockWaitMs?: number;
  /** How long a local merge waits for the person's signing program. */
  signingWaitMs?: number;
  /**
   * The branch work goes into, by name (`branchWorkGoesInto`): a task's own when its id is
   * given, else the project's working branch. Empty keeps the host default; a missing name
   * refuses the start.
   */
  workingBranch?: (repoDir: string, taskId?: string) => string | null | undefined;
  /** Whether the task's commands run in a container, so its working copy is a clone of its own (`makeTaskClone`). */
  ownClone?: (taskId: string) => boolean;
  /**
   * The hosts on the person's own server the app signs in to (a GitHub
   * Enterprise host): a fetch refused there waits for that host's sign-in,
   * as one refused by github.com does.
   */
  knownHosts?: () => readonly KnownForgeHost[];
};

/** A fetch overtaken by another fetch of the same ref runs again, this many times in all. */
const FETCH_ATTEMPTS = 3;

/** A cold online install of a large monorepo fits comfortably; a hang does not. */
const INSTALL_TIMEOUT_MS = 10 * 60 * 1000;

export { TASK_BRANCH_PREFIX } from "./taskBranches";
export {
  AWAY_COPY_REF_PREFIX,
  awayCopyRefFor,
  checkedOutRefFor,
  KEPT_REF_PREFIX,
  type KeptWork,
  keptRefFor,
  keptRefsFor,
  keptWorkSaid,
  OLDER_KEPT_REF_PREFIX,
  OLDER_SEEDED_REF,
  SEEDED_REF,
  sourceRefFor,
  sourceRefPatterns,
} from "./workspaceRefs";

/**
 * A retired worktree: removed, with the work it held saved first when any
 * never landed - or, the one exception, left in place because that save
 * failed and removing it would have thrown the work away.
 */
export type WorktreeRetirement =
  | { outcome: "removed"; kept: KeptWork | null }
  | { outcome: "kept"; reason: string };

/**
 * Where a repair works while its project's folder is missing (INF-572): the
 * folder that held it, or the nearest folder above that which exists.
 */
export function nearestFolderAbove(path: string): string {
  let dir = dirname(resolve(path));
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  return dir;
}

/** True when `path` is `folder` itself or anywhere beneath it. */
function holds(folder: string, path: string): boolean {
  const rel = relative(resolve(folder), resolve(path));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

export type { FolderStartReading } from "./managedCheckout";

export class WorkspaceService {
  /** Retired trees still being deleted in the background. */
  private readonly deletions = new Set<Promise<unknown[]>>();
  /** Warm trees between tasks; null when pooling is off. */
  private readonly pool: WorktreePool | null;
  private readonly seeds: WorktreeSeeds | null;
  private readonly managedCheckout: ManagedCheckout;
  /** One fetch from `origin` at a time per repository (`fetchDefaultBranch`). */
  private readonly fetchQueues = new Map<string, Promise<unknown>>();
  private readonly projectHeads = new ProjectFilesHeads((repoDir, fetch) =>
    this.dispatchBase(repoDir, "origin", { fetch, hostDefault: true }),
  );

  /** Each project's tracked file names at the commit last read (`projectFileNames`). */
  private readonly fileNames = new Map<string, { sha: string; names: Promise<string[]> }>();

  constructor(
    private readonly paths: WorkspacePaths,
    private readonly options: WorkspaceServiceOptions = {},
  ) {
    this.managedCheckout = new ManagedCheckout(
      (repoDir) => this.options.workingBranch?.(repoDir),
      (repoDir, branch) => this.fetchDefaultBranch(repoDir, branch),
    );
    this.pool =
      options.pool === false
        ? null
        : new WorktreePool(paths.worktreePoolDir, (dir) => this.discardDir(dir), options.pool);
    this.seeds = paths.worktreeSeedsDir
      ? new WorktreeSeeds(paths.worktreeSeedsDir, (dir) => this.discardDir(dir), options.seeds)
      : null;
  }

  /**
   * Install a fresh worktree's dependencies before the crewmate's first turn,
   * so the worktree can build without the crewmate spending a turn on it.
   * pnpm's content-addressed store is shared across every worktree on the
   * machine, so `--offline` usually links everything with no network; only
   * when the store is missing a package does the online attempt run. The
   * lockfile is frozen either way - installing never rewrites the branch.
   * pnpm runs as the search path offers it, through corepack when only
   * that is there (`pnpmCommand`).
   * A copy whose node_modules links outside it is left alone: pnpm would
   * write and delete in that other folder, which no one asked for here.
   * Never throws: a failed install is an outcome the caller records.
   */
  async installDependencies(cwd: string): Promise<DependencyInstall> {
    // What this computer installs is for its own system, and is a command of the task's run outside its container.
    if (taskCloneAt(cwd) || !existsSync(join(cwd, "pnpm-lock.yaml"))) return { outcome: "skipped" };
    const started = Date.now();
    try {
      if ((await linkOutOf(cwd)) !== null)
        return { outcome: "failed", ms: Date.now() - started, error: NODE_MODULES_LEADS_OUT };
    } catch (caught) {
      return { outcome: "failed", ms: Date.now() - started, error: installError(caught) };
    }
    const env: NodeJS.ProcessEnv = {
      ...hostEnv({ CI: "true" }),
      ...(this.options.searchPath ? { PATH: this.options.searchPath } : {}),
      // Corepack 0.26 through 0.31 (Node 22.14 ships 0.31) writes
      // `packageManager` into a package.json that lacks it, an edit to the
      // task's branch; a corepack-enabled pnpm runs through corepack too.
      COREPACK_ENABLE_AUTO_PIN: "0",
    };
    const pnpm: PnpmCommand | null = this.options.pnpm
      ? [this.options.pnpm]
      : await pnpmCommand(env);
    if (!pnpm) return { outcome: "failed", ms: Date.now() - started, error: PNPM_NOT_FOUND };
    const base = ["install", "--frozen-lockfile"];
    try {
      await this.pnpm(pnpm, cwd, [...base, "--offline"], env);
      return { outcome: "offline", ms: Date.now() - started };
    } catch {
      // The shared store lacks something: fetch it.
    }
    try {
      await this.pnpm(pnpm, cwd, base, env);
      return { outcome: "online", ms: Date.now() - started };
    } catch (caught) {
      return { outcome: "failed", ms: Date.now() - started, error: installError(caught) };
    }
  }

  private async pnpm(
    pnpm: PnpmCommand,
    cwd: string,
    args: string[],
    env: NodeJS.ProcessEnv,
  ): Promise<void> {
    const [file, ...words] = pnpm;
    // An install links thousands of files and may build native modules:
    // below the UI, with everything it starts (../utilityQos.ts).
    const command = atUtilityQos(file, [...words, ...args]);
    const install = execFileAsync(command.file, command.args, {
      cwd,
      timeout: this.options.installTimeoutMs ?? INSTALL_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      env,
    });
    const { child } = install;
    if (child.pid !== undefined) child.once("exit", processRoots.addOwnWork(child.pid));
    await install;
  }

  /**
   * Every task branch in a repo, with the task it belongs to: each branch
   * marked as a task's, and each `fm/task-<id>` (`taskBranches.ts`).
   * Read-only: boot reconciliation retires each leftover with
   * `retireTaskBranch`.
   */
  async listTaskBranches(repoDir: string): Promise<{ branch: string; taskId: string }[]> {
    return taskBranches(repoDir);
  }

  /**
   * A leftover task branch with no working copy goes the way a closed
   * task's does: whatever it holds that never landed is first saved on the
   * task's hidden kept ref (`keepUnlandedWork`), then the branch is deleted.
   * Answers why it stayed when the save or the delete failed - a branch
   * still checked out somewhere is refused by git and stays.
   */
  async retireTaskBranch(
    repoDir: string,
    branch: string,
    taskId: string,
  ): Promise<{ outcome: "removed" } | { outcome: "kept"; reason: string }> {
    try {
      await this.keepUnlandedWork({ cwd: "", repoDir, branch, taskId });
      await git(repoDir, ["branch", "-D", branch]);
      return { outcome: "removed" };
    } catch (caught) {
      return { outcome: "kept", reason: gitFailure(caught) };
    }
  }

  branchHead(repoDir: string, branch: string): Promise<string | null> {
    return readBranchHead(repoDir, branch);
  }

  /**
   * Complete committed-file checklist for a review at a named head. Use the
   * merge base of the branch work goes into, the project's working branch
   * when set, as the reviewer's own diff does. Never
   * fetch here: a review must describe the head the host actually named.
   */
  async reviewChangedFiles(
    repoDir: string,
    headSha: string,
    /** The approved version a part started on (`shape.built_on`): its own difference is read from there. */
    builtOn?: string,
    /** The default branch read in place of `origin`'s (`routedReviewBase`). */
    defaultBranch?: string,
  ): Promise<string[] | null> {
    // A named commit that is not in this checkout has no local checklist.
    // The reviewer reports that gap; it does not substitute another head.
    if (!(await resolveCommit(repoDir, headSha))) return null;
    const base =
      (await this.builtOnAt(repoDir, builtOn, headSha, defaultBranch)) ??
      (await reviewDiffBase(repoDir, defaultBranch, this.options.workingBranch?.(repoDir)));
    const out = await git(
      repoDir,
      ["diff", "--ignore-submodules=none", "--name-only", "-z", `${base}...${headSha}`],
      { trim: false },
    );
    return out.split("\0").filter(Boolean);
  }

  /**
   * The approved version a part started on, while this checkout holds it,
   * the head read still builds on it and has taken in nothing newer from
   * the default branch, whether or not that earlier part merged since: a
   * squash merge never puts the approved version on the default branch.
   * Else undefined, and the change reads from the default branch as any
   * other does.
   */
  async builtOnAt(
    repoDir: string,
    builtOn: string | undefined,
    headSha: string,
    /** As `reviewChangedFiles`'s. */
    defaultBranch?: string,
  ): Promise<string | undefined> {
    if (!builtOn) return undefined;
    const sha = await resolveCommit(repoDir, builtOn);
    if (!sha || !(await isAncestor(repoDir, sha, headSha))) return undefined;
    const fork = await git(repoDir, [
      "merge-base",
      await reviewDiffBase(repoDir, defaultBranch, this.options.workingBranch?.(repoDir)),
      headSha,
    ]).catch(() => null);
    return fork && (await isAncestor(repoDir, fork, sha)) ? sha : undefined;
  }

  /**
   * The change's own lines at a commit, as a sha256 (`readChangeReading`).
   * Null when the commit is not here. A pure update onto newer main or a
   * rebuild on a batch keeps the reading; an edited line, dropped line,
   * added change or spacing change does not (INF-148, INF-8988). `origin`'s
   * default branch is fetched when the reading needs it; a routed one
   * (`routedReviewBase`) was fetched when it was named.
   */
  async reviewChangeReading(
    repoDir: string,
    headSha: string,
    /** As `reviewChangedFiles`'s. */
    defaultBranch?: string,
    /** As `ChangeReadingBase.batchBases`. */
    batchBases: readonly string[] = [],
    /**
     * Bring the default branch up to date first when it may be stale, for a
     * reading compared with another; a read that only shows it skips the fetch.
     */
    fresh = true,
  ): Promise<string | null> {
    const working = defaultBranch ? undefined : this.options.workingBranch?.(repoDir)?.trim();
    return readChangeReading(repoDir, headSha, {
      ...(defaultBranch ? { defaultBranch } : {}),
      ...(working ? { workingBranch: working } : {}),
      batchBases,
      ...(defaultBranch || !fresh
        ? {}
        : {
            refresh: async () =>
              this.fetchDefaultBranch(repoDir, working || (await defaultBranchName(repoDir))),
          }),
    });
  }

  sinceRead(repoDir: string, from: string, to: string): Promise<SinceRead | null> {
    return readSince(repoDir, from, to);
  }

  /** The commit's git tree id (`readFilesTree`); null when the commit is not here. */
  async filesTree(repoDir: string, headSha: string): Promise<string | null> {
    return readFilesTree(repoDir, headSha);
  }

  /**
   * The commits under a head that the default branch does not hold, each
   * before the ones it builds on, so the first approved version among them
   * is the nearest. The nearest `COMMITS_UNDER_READ` only; none when they
   * cannot be read.
   */
  async commitsUnder(
    repoDir: string,
    headSha: string,
    /** As `reviewChangedFiles`'s. */
    defaultBranch?: string,
  ): Promise<string[]> {
    try {
      const base = await reviewDiffBase(
        repoDir,
        defaultBranch,
        this.options.workingBranch?.(repoDir),
      );
      const listed = await git(repoDir, [
        "rev-list",
        "--topo-order",
        `--max-count=${COMMITS_UNDER_READ}`,
        `${headSha}^@`,
        `^${base}`,
      ]);
      return listed.split("\n").filter(Boolean);
    } catch {
      return [];
    }
  }

  /**
   * The offered change's net text edits, from the default branch as it took
   * it. The batch it was rebuilt on and the approved versions under it are
   * not part of the change (`stackedBase`).
   */
  async changeLines(
    repoDir: string,
    headSha: string,
    /**
     * The approved versions the change may be built on, by their own ids or
     * replayed by a rebase: those under it are left out of the count
     * (`stackedBase`), and any other changes nothing.
     */
    builtOn: string | readonly ApprovedVersion[] = [],
    /** As `reviewChangedFiles`'s. */
    defaultBranch?: string,
    batchBases: readonly string[] = [],
    /** Those of `batchBases` that carried the change's own earlier versions (`batchCountBase`). */
    ownEarlier: readonly OwnEarlierAt[] = [],
  ): Promise<ChangeLineCount | null> {
    if (!(await resolveCommit(repoDir, headSha))) return null;
    try {
      const main = await reviewDiffBase(
        repoDir,
        defaultBranch,
        this.options.workingBranch?.(repoDir),
      );
      const batch = await nearestAncestor(repoDir, headSha, batchBases);
      const base = await stackedBase(repoDir, {
        head: headSha,
        main,
        fork: await git(repoDir, ["merge-base", main, headSha]),
        batch: batch && (await batchCountBase(repoDir, { batch, head: headSha, main, ownEarlier })),
        versions: typeof builtOn === "string" ? [{ head: builtOn }] : builtOn,
      });
      const lines = await countChangeLines(repoDir, base, headSha);
      return { base, ...lines, ...(await projectFolderChanges(repoDir, base, headSha)) };
    } catch {
      return null;
    }
  }

  /**
   * The ref a review measures from on a computer told the project's working
   * branch, as `reviewDiffBase` names it, brought up to date first when the
   * reading is compared with another. A failed fetch reads it as last fetched.
   */
  async workingReviewBase(repoDir: string, workingBranch: string, fetch: boolean): Promise<string> {
    if (fetch) await this.fetchDefaultBranch(repoDir, workingBranch).catch(() => undefined);
    return reviewDiffBase(repoDir, undefined, workingBranch);
  }

  /**
   * The ref a task's change is measured from when its work goes into a branch
   * other than its project's (docs/forge.md, "A task's own branch"), passed as
   * the readers' `defaultBranch`; undefined when it follows its project.
   */
  async taskReviewBase(
    repoDir: string,
    taskId: string,
    fetch: boolean,
  ): Promise<string | undefined> {
    const own = this.options.workingBranch?.(repoDir, taskId)?.trim();
    if (!own || own === this.options.workingBranch?.(repoDir)?.trim()) return undefined;
    return this.workingReviewBase(repoDir, own, fetch);
  }

  /**
   * The branch a review of a task's branch is measured from when
   * the branch's own remote names another project than this clone's
   * `origin`. A task that started before its project moved stays in the
   * clone it started in, whose `origin` still names the former address for
   * every other task there, while the task's own remote follows the
   * approved one (docs/helper.md, "Independent reviews"). That remote's
   * copy of the project's working branch when one is named, else its
   * declared default branch, is fetched into the remote's own tracking ref,
   * never `origin`'s, and named. Undefined when the branch follows
   * `origin`, whose branch the review reads as before. A failed read falls
   * back to that branch as this computer last read it; with none, it
   * throws, rather than measure against the former project.
   */
  async routedReviewBase(
    repoDir: string,
    branch: string,
    /** The project's working branch, read at that remote in place of its declared default. */
    workingBranch?: string,
  ): Promise<string | undefined> {
    const remote = await git(repoDir, ["config", "--get", `branch.${branch}.remote`]).catch(
      () => "",
    );
    if (!remote || remote === "origin" || remote === ".") return undefined;
    const address = (name: string) =>
      git(repoDir, ["ls-remote", "--get-url", "--", name]).catch(() => "");
    const routed = await address(remote);
    if (!routed || routed === (await address("origin"))) return undefined;
    const working = workingBranch?.trim();
    if (working) {
      const ref = `refs/remotes/${remote}/${working}`;
      try {
        await this.fetchDefaultBranch(repoDir, working, remote);
        return ref;
      } catch (caught) {
        // As for the default branch below: the branch as this computer last read it.
        if (await resolveCommit(repoDir, ref)) return ref;
        throw (
          forgeAuthRequired(routed, caught, this.options.knownHosts?.() ?? []) ??
          new Error(
            `${working} at the project's approved address could not be read, so the review has nothing to measure from: ${gitFailure(caught)}`,
          )
        );
      }
    }
    const head = `refs/remotes/${remote}/HEAD`;
    try {
      const declared = await git(repoDir, ["ls-remote", "--symref", "--", remote, "HEAD"], {
        timeoutMs: this.options.fetchTimeoutMs ?? REMOTE_TIMEOUT_MS,
        env: { GIT_TERMINAL_PROMPT: "0" },
      });
      const name = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(declared)?.[1];
      if (!name) throw new Error("The project's approved address declares no default branch.");
      await this.fetchDefaultBranch(repoDir, name, remote);
      await git(repoDir, ["symbolic-ref", head, `refs/remotes/${remote}/${name}`]);
      return `refs/remotes/${remote}/${name}`;
    } catch (caught) {
      const kept = await git(repoDir, ["symbolic-ref", "--quiet", head]).catch(() => "");
      if (kept && (await resolveCommit(repoDir, kept))) return kept;
      throw (
        forgeAuthRequired(routed, caught, this.options.knownHosts?.() ?? []) ??
        new Error(
          `The default branch at the project's approved address could not be read, so the review has nothing to measure from: ${gitFailure(caught)}`,
        )
      );
    }
  }

  /**
   * Lazily creates the default local-only repo with an initial commit. Two
   * starts at once (a start runs behind the first mate's answer, INF-3060)
   * share one creation, so neither finds the other's half-made repository.
   * With `format`, the repository is in that object format, as a computer
   * that runs work keeps the home's commits in its own (`createDefaultRepo`).
   */
  ensureDefaultRepo(format?: ObjectFormat): Promise<string> {
    if (this.creatingDefaultRepo)
      return format
        ? this.creatingDefaultRepo.then(() => this.ensureDefaultRepo(format))
        : this.creatingDefaultRepo;
    const dir = this.paths.defaultWorkspaceDir;
    if (
      this.defaultRepoReady &&
      existsSync(join(dir, ".git")) &&
      (!format || format === this.defaultRepoFormat)
    )
      return Promise.resolve(dir);
    const creating = this.createDefaultRepo(dir, format)
      .then((made) => {
        this.defaultRepoReady = true;
        this.defaultRepoFormat = format;
        return made;
      })
      .finally(() => {
        if (this.creatingDefaultRepo === creating) this.creatingDefaultRepo = undefined;
      });
    this.creatingDefaultRepo = creating;
    return creating;
  }

  private creatingDefaultRepo: Promise<string> | undefined;
  /** Set once this run has seen the default repository's first commit. */
  private defaultRepoReady = false;
  /** The object format this run last made or found the default repository in, when asked one. */
  private defaultRepoFormat: ObjectFormat | undefined;

  /**
   * Makes the default repository, or finishes one an earlier launch stopped
   * before its first commit (INF-3307): a `.git` with no commit has nothing a
   * task's branch can start from. Each step is safe to run again. With
   * `format`, one in the other format is made again while it holds only its
   * first commit and a commit a home sent before, as an earlier version left
   * a computer that runs work's, made in that computer's own format
   * (INF-15853); one holding a task's work is refused (`clearOtherFormat`).
   */
  private async createDefaultRepo(dir: string, format?: ObjectFormat): Promise<string> {
    if (format && existsSync(join(dir, ".git")))
      // i18n-exempt: an error's subject, which reaches Error in clearOtherFormat
      await clearOtherFormat(dir, format, "The default workspace here", async (ref, commit) =>
        ref === "refs/heads/main"
          ? (await git(dir, ["rev-list", "--count", commit])) === "1"
          : ref === SEEDED_REF || ref === OLDER_SEEDED_REF,
      );
    if (existsSync(join(dir, ".git"))) {
      try {
        await git(dir, ["rev-parse", "--verify", "HEAD^{commit}"]);
        return dir;
      } catch {
        // No first commit yet: finish making it below.
      }
    }
    await mkdir(dir, { recursive: true });
    await initRepository(dir, format, "workspace");
    await git(dir, ["config", "user.name", APP_GIT_NAME]);
    await git(dir, ["config", "user.email", APP_GIT_EMAIL]);
    await writeFile(
      join(dir, "README.md"),
      "# Infinitary workspace\n\nThe app-managed default workspace. Tasks not tied to a registered repo run here, one git worktree per task.\n",
    );
    await git(dir, ["add", "-A"]);
    await git(dir, ["commit", "-m", "initialize default workspace"]);
    return dir;
  }

  /**
   * A new task's exact or generated branch name, checked among
   * the branches of its project or, with none, of the default workspace
   * (`nameTaskBranch`, docs/architecture.md "A task's branch").
   */
  async taskBranchName(
    taskId: string,
    repoDir: string | undefined,
    stem: TaskBranchStem,
  ): Promise<string> {
    const repo = repoDir ?? (await this.ensureDefaultRepo());
    // A placed task may start from its remote while this computer’s project folder is missing.
    return nameTaskBranch({ taskId, repoDir: existsSync(repo) ? repo : undefined, ...stem });
  }

  /**
   * Creates the task's worktree on the branch the repository already marks
   * as the task's, else on `named` - the name its record holds, one made
   * now from a stem (`taskBranchName`), a moving task's own branch
   * (`MovingTaskBranch`), `fm/task-<id>` when none - marked as the task's,
   * starting at the
   * dispatch base (`dispatchBase`). A warm tree from the pool is taken when
   * one is idle for the repository - moved to the task's path and switched
   * to the new branch, its dependency tree intact - and a new one is added
   * otherwise. Idempotent: a retry reuses an existing matching worktree, or
   * checks out an existing branch without `-b`, so a leftover from a failed
   * or overlapping start never fails with "branch already exists"; a copy a
   * quit left at the task's own path before its branch switch is switched
   * now when the switch loses nothing (`copyToTakeBack`), its index written
   * first when a quit left it without one (`finishIndex`), one a quit left
   * there on its new branch before the branch's mark is reused on it
   * (`branchForWorktree`), and any other copy there not on the task's
   * branch is refused. `startAt`
   * can name a seeded dispatch base (`SEEDED_REF`) for projectless work,
   * or an exact review commit. An existing review copy moves only from its
   * previous assigned base, never over other commits or edits, in the folder
   * its record keeps (`copy`): a hand-over leaves a copy where it was, outside
   * this app's worktrees folder (docs/devices.md, "The work already there").
   */
  async createTaskWorktree(
    taskId: string,
    repoDir?: string,
    startAt?: DispatchBase | { headSha: string; previousHead?: string; copy?: string },
    remote?: { origin: string; pushOrigin?: string },
    named?: string | TaskBranchStem | MovingTaskBranch,
    fromBranch?: string,
  ): Promise<TaskWorkspace> {
    const started = Date.now();
    const at = startAt && "headSha" in startAt ? startAt : undefined;
    const repo = repoDir ?? (await this.ensureDefaultRepo());
    const cwd = at?.copy || join(this.paths.worktreesDir, taskId);
    const own = resolve(cwd) === resolve(this.paths.worktreesDir, taskId);
    const ownClone = this.options.ownClone?.(taskId) === true;
    const { branch, mayExist } = await branchForWorktree(
      repo,
      taskId,
      named,
      [fromBranch, this.options.workingBranch?.(repo, taskId)],
      own ? cwd : undefined,
    );
    await mkdir(this.paths.worktreesDir, { recursive: true });
    await git(repo, ["worktree", "prune"]);
    await syncTaskClone(cwd);
    if (at && (await resolveCommit(repo, at.headSha)) !== at.headSha)
      throw new Error(`The assigned commit ${at.headSha} is not in this repository.`);
    const place = await worktreePlace(repo, cwd, branch, at, own);
    if (place.refused === "edits")
      throw new Error("The working copy has edits; nothing was replaced.");
    if (place.refused === "commits")
      throw new Error("The working copy has other commits; nothing was replaced.");
    if (place.refused === "stranded")
      throw new Error(
        m.projectsFolderCopyStranded({ copy: cwd, folder: dirname(place.repository) }),
      );
    if (place.refused === "other")
      throw new Error(`Worktree path ${cwd} exists but is not on ${branch}; refuse to reuse it.`);
    // A start cut short before its project was set to containers left a worktree, which no container can hold.
    const standing = place.place === "reuse" && ownClone && !taskCloneAt(cwd);
    if (standing && (await git(cwd, ["status", "--porcelain"])))
      throw new Error("The working copy has edits; nothing was replaced.");
    if (place.place === "reuse" && !standing) {
      if (place.moveTo) await giveToClone(cwd, [place.moveTo]);
      // Only an idle copy still at its assigned base may move. A checkout reads
      // a file whose details git saved are stale, as a resting pass leaves every
      // file it shares again (`shareFiles`), where `reset --keep` refuses it
      // unread (INF-17839). It also refuses an edit that raced the clean check
      // in `worktreePlace`, and takes the branch along from a detached HEAD.
      if (place.moveTo || place.attach) await checkOutClone(cwd, branch, place.moveTo);
      if (remote) await inheritWorktreeRemotes(repo, cwd, remote);
      await bindCloneRemote(cwd, remote, branch);
      await syncTaskClone(cwd);
      // A quit between a warm copy's switch and the drop below leaves the pool's ref there.
      if (own) await dropHandoverMark(cwd);
      await markTaskBranch(repo, branch, taskId);
      return { taskId, cwd, branch, repoDir: repo };
    }
    const leftover = place.place === "take" ? place.source : null;
    const unindexed = place.place === "take" && place.unindexed;
    if (place.place === "clear") await removeInPlace(cwd);
    await forgetTaskClone(cwd);
    const existing = await branchExists(repo, branch);
    if (existing && !mayExist)
      throw new Error(`The branch ${branch} is taken. Give this task another branch name.`);
    if (existing && at && typeof named === "object" && "moving" in named)
      await takeLeftoverBranch(repo, taskId, branch, at.headSha);
    const existingHead = existing ? await this.branchHead(repo, branch) : null;
    if (at && existing && existingHead !== at.headSha)
      throw new Error("The task's branch holds another commit; nothing was replaced.");
    if (remote) await inheritWorktreeRemotes(repo, repo, remote, branch);
    try {
      const base: DispatchBase = at
        ? { sha: at.headSha, ref: at.headSha, fetch: "none" }
        : existing
          ? { sha: existingHead ?? "", ref: branch, fetch: "none" }
          : startAt && "sha" in startAt
            ? startAt
            : await this.dispatchBase(repo, remote ? taskRemoteName(branch) : "origin", {
                // A task's own branch, by its id, before the project's working branch.
                named: fromBranch || this.options.workingBranch?.(repo, taskId) || undefined,
              });
      if (ownClone) {
        if (!existing) await git(repo, ["branch", "--no-track", branch, base.sha]);
        await markTaskBranch(repo, branch, taskId);
        if (leftover || standing) await this.discardDir(cwd);
        await git(repo, ["worktree", "prune"]);
        await makeTaskClone({ cwd, taskId, repoDir: repo, branch });
        await bindCloneRemote(cwd, remote, branch);
        const acquired = { source: "new" as const, base, ms: Date.now() - started };
        return { taskId, cwd, branch, repoDir: repo, acquired };
      }
      const checkout = existing ? [branch] : ["-b", branch, base.sha];
      const add = existing ? [cwd, branch] : ["-b", branch, cwd, base.sha];
      let source: WorktreeAcquisition["source"] = "new";
      const arrived =
        leftover ?? (this.pool && (await this.pool.acquire(repo, cwd)) ? "pool" : null);
      let switched = false;
      if (arrived) {
        try {
          if (unindexed) await finishIndex(cwd);
          await git(cwd, ["checkout", "--quiet", ...checkout]);
          source = arrived;
          switched = true;
        } catch (caught) {
          console.warn(
            `[workspace] a ${leftover ? "leftover" : "pooled"} tree could not take ${branch}:`,
            caught,
          );
          await this.discardDir(cwd);
          await git(repo, ["worktree", "prune"]);
        }
      }
      // A cloned copy is still a new one, as computers that run work report it (`workCopyOrders.ts`).
      let cloned = false;
      if (!switched && base.sha && (await this.seeds?.addDetached(repo, cwd, base.sha))) {
        try {
          await git(cwd, ["checkout", "--quiet", ...checkout]);
          cloned = true;
        } catch (caught) {
          console.warn(`[workspace] a cloned tree could not take ${branch}:`, caught);
          await this.discardDir(cwd);
          await git(repo, ["worktree", "prune"]);
        }
      }
      if (switched) await dropHandoverMark(cwd);
      else if (!cloned) await git(repo, ["worktree", "add", ...add]);
      if (remote) await inheritWorktreeRemotes(repo, cwd, remote);
      await markTaskBranch(repo, branch, taskId);
      return {
        taskId,
        cwd,
        branch,
        repoDir: repo,
        acquired: { source, base, ms: Date.now() - started },
      };
    } catch (error) {
      if (remote && !existing) await releaseTaskRemote(repo, branch);
      throw error;
    }
  }

  /**
   * The checks `createTaskWorktree` runs for a moving task's working copy at
   * `head` on its own `branch` in `repoDir`, read without changing anything
   * (docs/helper.md, "A move's rehearsal"): where its branch would come
   * from, what its folder holds now and what a branch of its name there
   * holds. `unread` is the tip of such a branch while `head` has not arrived
   * here or is not known, which whoever holds `head` reads. A repository not
   * made yet holds nothing that refuses.
   */
  async rehearseMovingWorktree(
    taskId: string,
    repoDir: string | undefined,
    head: string | undefined,
    branch: string,
  ): Promise<WorktreeRehearsal> {
    const cwd = join(this.paths.worktreesDir, taskId);
    const pathTaken: WorktreeRehearsal = {
      refused: {
        kind: "path",
        ...saidLine(saidPart("crewmateMoveRefusedFolder")),
      },
    };
    if (!repoDir || !existsSync(repoDir)) return existsSync(cwd) ? pathTaken : {};
    let named: string;
    try {
      ({ branch: named } = await branchForWorktree(repoDir, taskId, { moving: branch }, [
        this.options.workingBranch?.(repoDir, taskId),
      ]));
    } catch (caught) {
      return {
        refused: {
          kind: "branch",
          text: caught instanceof Error ? caught.message : String(caught),
        },
      };
    }
    // Without `head`, a copy already on the task's branch is the landing's to read.
    const place = head
      ? await worktreePlace(repoDir, cwd, named, { headSha: head }, true)
      : existsSync(cwd) &&
          !(await isMatchingWorktree(cwd, named)) &&
          !(await copyToTakeBack(cwd, repoDir))
        ? { refused: "other" }
        : {};
    if ("refused" in place) return pathTaken;
    if (!(await branchExists(repoDir, named))) return {};
    const reading = await leftoverBranchReading(repoDir, taskId, named, head);
    if ("refused" in reading) return { refused: { kind: "branch", ...saidLine(reading.refused) } };
    return "unread" in reading ? { unread: { branch: named, tip: reading.unread } } : {};
  }

  /**
   * A dispatch base at a named ref of the repository (INF-799 `branch_from`):
   * another task's branch or the kept ref its work was saved on. Throws in
   * words when the ref names no commit here.
   */
  async baseAt(repo: string, ref: string): Promise<DispatchBase> {
    const sha = await resolveCommit(repo, ref);
    if (!sha)
      throw new Error(`${ref} names no commit in this project, so there is nothing to start from.`);
    return { sha, ref, fetch: "none" };
  }

  /**
   * A dispatch base at an earlier part's approved version (docs/task-graph.md,
   * "A part that starts at approval"): the commit when this project already
   * holds it, else fetched from its pushed branch where the project lives.
   * Throws in words when neither has it.
   */
  async approvedBaseAt(
    repo: string,
    head: string,
    branch: string,
    remoteName = "origin",
  ): Promise<DispatchBase> {
    if (!(await resolveCommit(repo, head)))
      await git(repo, ["fetch", "--quiet", "--no-tags", remoteName, `refs/heads/${branch}`], {
        timeoutMs: this.options.fetchTimeoutMs ?? REMOTE_TIMEOUT_MS,
        env: { GIT_TERMINAL_PROMPT: "0" },
      }).catch(() => {});
    if (!(await resolveCommit(repo, head)))
      throw new Error(
        `The approved version ${head} of ${branch} is not in this project and could not be fetched, so there is nothing to start from.`,
      );
    return { sha: head, ref: branch, fetch: "none" };
  }

  /**
   * The commit a project's own `.infinitary` files are read at: the host's
   * default branch even while a working branch is set (docs/forge.md, "The
   * working branch").
   */
  projectFilesHead(repoDir: string, fetch: boolean): Promise<string> {
    return this.projectHeads.head(repoDir, fetch);
  }

  /**
   * The names of the files a project tracks where its work starts, from its
   * own copy with nothing fetched, none for a repository with no commit yet.
   * The same array answers until that commit moves.
   */
  async projectFileNames(repoDir: string): Promise<readonly string[]> {
    let sha: string;
    try {
      sha = this.options.workingBranch?.(repoDir)?.trim()
        ? (await this.dispatchBase(repoDir, "origin", { fetch: false })).sha
        : await this.projectFilesHead(repoDir, false);
    } catch (caught) {
      if ((await git(repoDir, ["rev-list", "--all", "--max-count=1"])) === "") return [];
      throw caught;
    }
    const kept = this.fileNames.get(repoDir);
    if (kept?.sha === sha) return kept.names;
    const names = git(repoDir, ["ls-tree", "-r", "-z", "--name-only", sha], { trim: false }).then(
      (listing) => listing.split("\0").filter(Boolean),
    );
    this.fileNames.set(repoDir, { sha, names });
    names.catch(() => this.fileNames.delete(repoDir));
    return names;
  }

  /**
   * Where a new task starts (captain's board answer, 2026-09-23: "fetch the
   * default branch at dispatch"). The branch is the working branch when one
   * is set, otherwise the host default. With an `origin`, it is fetched -
   * bounded, never prompting - and the base is whichever of the local branch
   * and `origin/<branch>` is further ahead, `origin` when they diverged. A
   * failed fetch of a branch already seen uses that last commit and says so.
   * A missing working branch refuses the start. Without an `origin` and
   * without a working branch, the base is the local default branch.
   */
  async dispatchBase(
    repo: string,
    remoteName = "origin",
    {
      fetch: fetchFirst = true,
      named,
      hostDefault = false,
    }: {
      fetch?: boolean;
      /** The branch to start from, in place of the project's working branch. */
      named?: string;
      /** Read the host default even when a working branch is set, as project files are. */
      hostDefault?: boolean;
    } = {},
  ): Promise<DispatchBase> {
    const configured =
      named?.trim() ||
      (hostDefault ? undefined : this.options.workingBranch?.(repo)?.trim()) ||
      undefined;
    const remotes = await git(repo, ["remote"]).catch(() => "");
    if (!remotes.split("\n").some((remote) => remote.trim() === remoteName)) {
      const name = configured ?? (await defaultBranchName(repo));
      const sha = await resolveCommit(repo, `refs/heads/${name}`);
      if (sha) return { sha, ref: name, fetch: "none" };
      if (configured) throw new Error(m.projectsWorkingBranchMissing({ branch: configured }));
      return {
        sha: await git(repo, ["rev-parse", "--verify", "HEAD^{commit}"]),
        ref: "HEAD",
        fetch: "none",
      };
    }
    const origin = await git(repo, ["remote", "get-url", remoteName]).catch(() => "");
    const name = configured ?? (await defaultBranchName(repo));
    let fetch: DispatchBase["fetch"] = fetchFirst ? "fetched" : "none";
    let fetchError: string | undefined;
    try {
      if (fetchFirst) await this.fetchDefaultBranch(repo, name, remoteName);
    } catch (caught) {
      const authRequired = forgeAuthRequired(origin, caught, this.options.knownHosts?.() ?? []);
      if (authRequired) throw authRequired;
      fetch = "failed";
      fetchError = gitFailure(caught);
    }
    const local = await resolveCommit(repo, `refs/heads/${name}`);
    const remote = await resolveCommit(repo, `refs/remotes/${remoteName}/${name}`);
    const failure = fetchError ? { fetchError } : {};
    // The local branch wins only when it is strictly ahead of origin's.
    const pushOrigin = await git(repo, ["config", "--get", `remote.${remoteName}.pushurl`]).catch(
      () => "",
    );
    const where = forgeOf(origin, this.options.knownHosts?.() ?? []);
    const samePush =
      !pushOrigin ||
      pushOrigin === origin ||
      Boolean(
        where.host &&
          where.owner &&
          where.name &&
          contributionOriginMatches(
            { origin, fullName: `${where.owner}/${where.name}` },
            pushOrigin,
            where.kind,
          ),
      );
    const localAhead =
      samePush &&
      local !== null &&
      remote !== null &&
      local !== remote &&
      (await isAncestor(repo, remote, local));
    if (remote && !localAhead)
      return { sha: remote, ref: `${remoteName}/${name}`, fetch, ...failure };
    if (local) return { sha: local, ref: name, fetch, ...failure };
    if (configured) throw new Error(m.projectsWorkingBranchMissing({ branch: configured }));
    return {
      sha: await git(repo, ["rev-parse", "--verify", "HEAD^{commit}"]),
      ref: "HEAD",
      fetch,
      ...failure,
    };
  }

  /**
   * Best-effort refresh for a registered managed checkout after host merge.
   * Only a clean folder on the branch work goes into may fast-forward from
   * origin; every other state is refused with its typed cause (INF-549).
   * Such a folder that already holds `reach`, the merged commit, is up to
   * date without a fetch: a batch settles each of its changes in turn, and
   * the first one's fetch brings the folder past every other's (INF-14571).
   */
  refreshManagedCheckout(
    repoDir: string,
    reach?: string,
  ): Promise<{ refreshed: true } | FolderRefreshRefusal> {
    return this.managedCheckout.refreshManagedCheckout(repoDir, reach);
  }

  /**
   * The check at each app start (INF-572): fetch the branch work goes into,
   * then fast-forward only a clean folder on it. Anything else is left or
   * refused with its cause. Anything that cannot be read is `unread`.
   */
  refreshAtStart(repoDir: string): Promise<FolderStartReading> {
    return this.managedCheckout.refreshAtStart(repoDir);
  }

  /** The branch work goes into, or "" when the folder is gone or names none. */
  folderDefaultBranch(repoDir: string): Promise<string> {
    return this.managedCheckout.folderDefaultBranch(repoDir);
  }

  /** The branch the folder has checked out, or "" when it is gone or on none. */
  folderCheckedOut(repoDir: string): Promise<string> {
    return this.managedCheckout.folderCheckedOut(repoDir);
  }

  /**
   * Whether a project's folder is checked out on `branch` with no
   * uncommitted edits, read without changing it.
   */
  folderClean(repoDir: string, branch: string): Promise<boolean> {
    return this.managedCheckout.folderClean(repoDir, branch);
  }

  /**
   * Whether a project's folder is up to date, read without changing it
   * (INF-549): clean, on `branch`, and at or past `reach` - or, with no
   * `reach` known, at or past origin's `branch` as last fetched.
   */
  folderCurrent(repoDir: string, branch: string, reach?: string): Promise<boolean> {
    return this.managedCheckout.folderCurrent(repoDir, branch, reach);
  }

  /**
   * Fetches `origin`'s `branch` into `refs/remotes/origin/<branch>`. Git
   * reads that ref before it downloads and refuses to move it when another
   * fetch moved it meanwhile, so a dispatch a merge starts would fail that
   * merge's refresh. The app's own fetches of one repository therefore run
   * one at a time, and a fetch that lost to one outside the app - a
   * crewmate's own `git fetch` in its worktree, which shares these refs -
   * runs again, up to `FETCH_ATTEMPTS` in all. A failure that left the ref
   * where it was is the fetch's own and throws at once.
   */
  private async fetchDefaultBranch(
    repo: string,
    branch: string,
    remoteName = "origin",
  ): Promise<void> {
    await this.oneFetchAtATime(repo, () => this.fetchDefaultBranchOnce(repo, branch, remoteName));
  }

  /**
   * Runs `fetch` after every earlier fetch of the same repository settles,
   * as every fetch the app makes there must (`fetchDefaultBranch`).
   */
  async oneFetchAtATime(repo: string, fetch: () => Promise<unknown>): Promise<void> {
    const key = resolve(repo);
    const run = (this.fetchQueues.get(key) ?? Promise.resolve()).catch(() => {}).then(fetch);
    this.fetchQueues.set(key, run);
    try {
      await run;
    } finally {
      if (this.fetchQueues.get(key) === run) this.fetchQueues.delete(key);
    }
  }

  private async fetchDefaultBranchOnce(
    repo: string,
    branch: string,
    remoteName: string,
  ): Promise<void> {
    const tracking = `refs/remotes/${remoteName}/${branch}`;
    for (let attempt = 1; ; attempt++) {
      const before = await resolveCommit(repo, tracking);
      try {
        await git(
          repo,
          ["fetch", "--quiet", "--no-tags", remoteName, `+refs/heads/${branch}:${tracking}`],
          {
            timeoutMs: this.options.fetchTimeoutMs ?? REMOTE_TIMEOUT_MS,
            env: { GIT_TERMINAL_PROMPT: "0" },
          },
        );
        return;
      } catch (caught) {
        const moved = (await resolveCommit(repo, tracking)) !== before;
        if (!moved || attempt >= FETCH_ATTEMPTS) throw caught;
      }
    }
  }

  /**
   * Lands a finished task's branch into the branch work goes into, whichever
   * branch the folder has checked out. Deliberately forge-agnostic: pure
   * local git, fast-forward when possible, a merge commit otherwise, and
   * never a forge API. With that branch checked out the merge runs in the
   * folder (`landInFolder`); on any other branch the folder is never
   * touched (`landBesideFolder`). A refusal gives the concrete reason and
   * leaves the project as found, or says the folder could not be put back. Lands of one repository take turns,
   * so every read here, `beforeDispatch` included, runs once this one's turn
   * comes (`landInTurn`). `onSigning` hears that the person's signing
   * program is about to be asked, in a project that signs its commits.
   */
  landTaskWork(
    workspace: TaskWorkspace & { authored?: { head: string; subject: string; body: string } },
    beforeDispatch?: (head?: string) => string | undefined,
    onSigning?: () => void,
  ): Promise<{ mode: "fast-forward" | "merge"; into: string; landed?: LocalLanding }> {
    const signer = new MergeSigner(workspace.repoDir, onSigning, this.options.signingWaitMs);
    return landInTurn(
      workspace.repoDir,
      () => this.landTaskWorkNow(workspace, signer, beforeDispatch),
      this.options.heldLockWaitMs,
    );
  }

  private async landTaskWorkNow(
    workspace: TaskWorkspace & { authored?: { head: string; subject: string; body: string } },
    signer: MergeSigner,
    beforeDispatch?: (head?: string) => string | undefined,
  ): Promise<{ mode: "fast-forward" | "merge"; into: string; landed?: LocalLanding }> {
    const { repoDir, branch, authored } = workspace;
    await bringTaskBranch(workspace.cwd);
    const head = await git(repoDir, ["rev-parse", `${branch}^{commit}`]);
    const current = await git(repoDir, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(
      () => "",
    );
    const into = await landingBranch(
      repoDir,
      this.options.workingBranch?.(repoDir, workspace.taskId || undefined),
    );
    if (!into) throw new Error("The repository is on a detached HEAD; check out a branch first.");
    const target = await git(repoDir, ["rev-parse", `refs/heads/${into}^{commit}`]);
    const base = await git(repoDir, ["merge-base", target, head]);

    const check = () => {
      const refusal = beforeDispatch?.(head);
      if (refusal) throw new Error(refusal);
    };
    if (authored && authored.head !== head)
      throw new Error("The local branch changed after its story was checked.");
    // A branch already in, merged by hand (#1074), lands with nothing to
    // write: a merge commit beside the folder would add an empty one. It
    // names nothing landed, since this land brought no commit in.
    if (base === head) {
      check();
      return { mode: "fast-forward", into };
    }
    const message = authored
      ? [authored.subject, authored.body].filter(Boolean).join("\n\n")
      : "integrate task work";
    const input = { repoDir, branch, into, target, head, message, signer, check };
    const { mode, landed } =
      into === current ? await landInFolder({ ...input, base }) : await landBesideFolder(input);
    return { mode, into, landed };
  }

  /**
   * The head of a task's branch once it is in the branch its local merge
   * lands in (`landTaskWork`), merged there by hand (#1074); undefined while
   * it is not, or when either cannot be read.
   */
  async landedHead(
    workspace: Pick<TaskWorkspace, "taskId" | "branch" | "repoDir">,
  ): Promise<string | undefined> {
    const { repoDir, taskId } = workspace;
    const working = this.options.workingBranch?.(repoDir, taskId || undefined);
    const into = await landingBranch(repoDir, working).catch(() => "");
    return headLandedIn(repoDir, workspace.branch, into);
  }

  /**
   * Whether `commit` is on the project's main line in `repoDir` (INF-3169's
   * plan, piece 2): reachable from its checked-out HEAD or a tracked
   * integration ref, the same refs `taskWorkStatus` counts as merged. Null
   * when the commit cannot be found there, so nobody can say. With a task,
   * its own branch's line counts in place of the project's. A squash
   * merge's original commits read false; its pull request's merged flag is
   * the fact for those.
   */
  async commitOnMain(repoDir: string, commit: string, taskId?: string): Promise<boolean | null> {
    if (!repoDir) return null;
    const sha = await resolveCommit(repoDir, commit);
    if (!sha) return null;
    const refs = await trackedIntegrationRefs(
      { taskId: "", cwd: "", branch: "", repoDir },
      this.options.workingBranch?.(repoDir, taskId),
    );
    for (const ref of ["HEAD", ...refs]) if (await isAncestor(repoDir, sha, ref)) return true;
    return false;
  }

  /** Git's full id for `commit`, which may be short, in `repoDir`; null when it is not found there. */
  async fullCommit(repoDir: string, commit: string): Promise<string | null> {
    return repoDir ? resolveCommit(repoDir, commit) : null;
  }

  /**
   * What removing the worktree would lose, by the one reading every
   * computer uses (`unmergedWork`): edits the kept commit does not hold,
   * and commits of its branch, and those its checkout made, that neither
   * landed (its repository's checked-out HEAD or a tracked integration
   * ref, `trackedIntegrationRefs`) nor are in `kept`. Without `strict`, a
   * missing worktree or branch counts as nothing to lose, so a discard can
   * still clean up the bookkeeping. Naming `kept`, null included, is a
   * removal's last reading, so it also refuses, with `CopyHoldsUnreadFiles`,
   * a container's copy with files that can be neither read nor kept.
   */
  async taskWorkStatus(
    workspace: TaskWorkspace,
    options: { strict?: boolean; kept?: string | null } = {},
  ): Promise<UnmergedWork> {
    await syncTaskClone(workspace.cwd, { whole: options.kept !== undefined });
    let mainLine: string[];
    try {
      mainLine = await trackedIntegrationRefs(
        workspace,
        this.options.workingBranch?.(workspace.repoDir, workspace.taskId || undefined),
      );
    } catch (caught) {
      if (options.strict) throw caught;
      // Nobody can say what merged: only the folder's edits are read.
      return {
        ...(await unmergedWork({ ...workspace, branch: "" }, [], options)),
        unlandedCommits: 0,
      };
    }
    return unmergedWork(workspace, ["HEAD", ...mainLine], options);
  }

  /**
   * A closed task's worktree ALWAYS goes (captain, 2026-09-22: "when a task
   * closes, its worktree gets cleaned up period. no exceptions"). Whatever
   * it holds that never landed - uncommitted edits, tracked and untracked
   * (ignored files are not work), and branch commits - is first saved as ONE
   * commit on the task's hidden kept ref (`keptRefFor`), so removing it
   * destroys nothing. Git ancestry only decides whether that save is
   * needed; it never decides whether the tree goes, because a squash-merged
   * pull request reads as unlanded to ancestry forever.
   *
   * The one exception: when the save itself fails, or the tree holds work
   * the save does not (`retireCopy`, the rule every computer's copies go
   * by), the tree stays exactly as it was and the outcome says why - never
   * a removal on a guess.
   */
  async retireTaskWorktree(
    workspace: TaskWorkspace,
    options: { keepAlways?: boolean } = {},
  ): Promise<WorktreeRetirement> {
    const retired = await retireCopy(
      homeCopies(this, async () => workspace),
      workspace.taskId,
      // Its own kept ref is in its own repository already.
      { ...options, home: async () => workspace.repoDir || workspace.cwd },
    );
    if (retired.outcome === "removed") return retired;
    const reason =
      retired.outcome === "kept"
        ? retired.reason
        : // i18n-exempt: a reason for the log and the caller's own record, never drawn
          "nowhere to keep its work";
    console.warn(`[workspace] kept ${workspace.cwd}: its work could not be saved: ${reason}`);
    return { outcome: "kept", reason };
  }

  /**
   * Saves what a worktree holds that never landed as one commit - the
   * worktree's full state (a temporary index, so the crewmate's own index
   * is untouched) whose parents are the checked-out tip, the branch head
   * when it differs, and any earlier save for the same task - and points
   * the task's kept ref at it. An earlier save that already holds that
   * state and every unlanded commit is the save, so keeping again answers
   * the same commit. Null when nothing is unlanded, unless
   * `keepAlways` asks for the save anyway (an escalation's brief names the
   * ref, so it must exist whatever ancestry says). Throws when
   * a tree still on disk cannot be read as a checkout: then nothing proves
   * it holds no work.
   */
  async keepUnlandedWork(
    workspace: TaskWorkspace,
    options: { keepAlways?: boolean } = {},
  ): Promise<KeptWork | null> {
    const { cwd, repoDir, taskId } = workspace;
    await syncTaskClone(cwd);
    const tips = await workTips(workspace);
    const tip = tips[0];
    const dirty =
      cwd && existsSync(cwd) ? (await git(cwd, ["status", "--porcelain"])) !== "" : false;
    if (!tip) return null;
    const integrationRefs = await trackedIntegrationRefs(
      workspace,
      this.options.workingBranch?.(repoDir, taskId),
    );
    const unlandedCommits = await countCommits(repoDir, tips, ["HEAD", ...integrationRefs]);
    if (!dirty && unlandedCommits === 0 && !options.keepAlways) return null;

    const tree = dirty
      ? await worktreeTree(cwd, tip)
      : await git(repoDir, ["rev-parse", `${tip}^{tree}`]);
    const ref = keptRefFor(taskId);
    let earlier = "";
    // An earlier save, under Firstmate 3000's name too, stays an ancestor.
    for (const name of keptRefsFor(taskId)) {
      try {
        earlier = await git(repoDir, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`]);
        if (earlier) break;
      } catch {
        // The first save for this task, under this name.
      }
    }
    if (
      earlier &&
      (await git(repoDir, ["rev-parse", `${earlier}^{tree}`])) === tree &&
      (await countCommits(repoDir, tips, [earlier, "HEAD", ...integrationRefs])) === 0
    ) {
      if ((await this.branchHead(repoDir, ref)) !== earlier)
        await git(repoDir, ["update-ref", "-m", `keep task ${taskId}`, ref, earlier]);
      return { ref, sha: earlier, dirty, unlandedCommits };
    }
    const parents = [...new Set([...tips, earlier].filter(Boolean))].flatMap((sha) => ["-p", sha]);
    const sha = await saveKeptCommit(workspace, { tree, parents, ref, unlandedCommits, dirty });
    return { ref, sha, dirty, unlandedCommits };
  }

  /**
   * The directories under the app's worktrees area, by name (a task id
   * when the app made it). Boot hygiene reads it to find trees no record
   * explains.
   */
  listWorktreeDirs(): string[] {
    try {
      return readdirSync(this.paths.worktreesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && entry.name !== CLONE_SETTINGS_FOLDER)
        .map((entry) => entry.name);
    } catch {
      return [];
    }
  }

  /**
   * The workspace a tree under the worktrees area really is, read from git
   * itself - for a tree whose task record is gone. The branch is named
   * only when it is the app's own branch for that task, marked as its or
   * `fm/task-<name>` (`taskBranches.ts`), so retiring the tree
   * never deletes a branch the app did not make. Null when the directory
   * is not a checkout of its own.
   */
  async workspaceAt(name: string): Promise<TaskWorkspace | null> {
    const cwd = join(this.paths.worktreesDir, name);
    try {
      await assertCheckoutRoot(cwd);
      await syncTaskClone(cwd);
      const repoDir = await repositoryAt(cwd);
      let branch = "";
      try {
        const head = await git(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
        if ((await taskOfBranch(repoDir, head)) === name) branch = head;
      } catch {
        // Detached: no branch to retire with it.
      }
      return { taskId: name, cwd, branch, repoDir };
    } catch {
      return null;
    }
  }

  /**
   * Removes a directory under the worktrees area only when it is empty -
   * the stale path a failed `worktree add` can leave. Answers whether it
   * is gone.
   */
  async removeEmptyWorktreeDir(name: string): Promise<boolean> {
    const dir = join(this.paths.worktreesDir, name);
    try {
      if (readdirSync(dir).length > 0) return false;
      await rm(dir, { recursive: true, force: true });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Removes a task's worktree and branch (decision D-13: a task's workspace
   * dies with it). The repo itself and anything merged from the branch stay.
   *
   * The tree leaves its path in one rename into the trash, git forgets the
   * worktree and the branch, and this returns: deleting the tree itself -
   * with `node_modules`, tens of thousands of files and many seconds of
   * disk and CPU - happens in the background below the UI, so a settle
   * never waits on it (character-jank scout, fm3000-character-anim-jank-s1).
   * A tree the rename cannot move is removed in place, as before.
   * `keepBranch` removes only the tree: the branch is the copy this Mac
   * holds of a task that runs on another computer (docs/helper.md,
   * "Moving a task off a computer that is out of reach").
   */
  async removeTaskWorktree(
    workspace: TaskWorkspace,
    options: { keepBranch?: boolean } = {},
  ): Promise<void> {
    // A task that works in place (the personal workspace, a folder repair)
    // has the repository itself, or the folder above a missing one, as its
    // directory: there is no worktree, and the fallback below would delete
    // that folder with everything in it (INF-585).
    if (!workspace.cwd || holds(workspace.cwd, workspace.repoDir)) return;
    // Optional metadata cleanup must not prevent retirement when the project moved or vanished.
    await releaseTaskRemote(workspace.repoDir, workspace.branch).catch((error: unknown) => {
      console.warn("[workspace] task remote cleanup was unavailable:", gitFailure(error));
    });
    if (taskCloneAt(workspace.cwd)) {
      await this.discardDir(workspace.cwd);
      await forgetTaskClone(workspace.cwd);
    } else if (!(await this.parkInPool(workspace))) {
      const trashed = await this.moveToTrash(workspace.cwd);
      if (trashed) {
        // The worktree's path is gone, so prune drops its bookkeeping.
        void this.deleteInBackground(trashed);
        await pruneWorktrees(workspace.repoDir);
      } else {
        try {
          await git(workspace.repoDir, ["worktree", "remove", "--force", workspace.cwd]);
        } catch {
          // The worktree dir may already be gone; prune bookkeeping either way.
          // Only a tree under the worktrees area is deleted without git: any
          // other directory git refused is not this repository's worktree,
          // such as the folder a repair started in before its project's
          // folder was named somewhere else (INF-585).
          if (dirname(resolve(workspace.cwd)) === resolve(this.paths.worktreesDir)) {
            await removeInPlace(workspace.cwd);
          }
          await pruneWorktrees(workspace.repoDir);
        }
      }
    }
    if (options.keepBranch) return;
    try {
      await git(workspace.repoDir, ["branch", "-D", workspace.branch]);
    } catch {
      // Branch already gone.
    }
  }

  /**
   * A removed tree goes to the warm pool instead of the trash when it can
   * (`WorktreePool.park`): only a tree the app made, under the worktrees
   * area. Every caller has already saved the work it held, or chose to
   * throw it away - exactly what deleting it assumed - and the pool resets
   * it clean before any other task can have it.
   */
  private async parkInPool(workspace: TaskWorkspace): Promise<boolean> {
    const { cwd, repoDir } = workspace;
    if (!this.pool || !cwd || !repoDir) return false;
    if (dirname(resolve(cwd)) !== resolve(this.paths.worktreesDir) || !existsSync(cwd)) {
      return false;
    }
    return this.pool.park(cwd, repoDir);
  }

  /**
   * Boot: finish the pool returns a quit interrupted, and retire idle trees
   * and kept checkouts past their budget or age. Runs in the background;
   * never throws.
   */
  sweepPool(): void {
    if (this.pool) void this.pool.sweep().catch(() => {});
    if (this.seeds) void this.seeds.sweep().catch(() => {});
  }

  /** The clean checkout kept for a working copy's repository, if there is one (`WorktreeSeeds.seedFor`). */
  async cleanCheckout(work: string): Promise<string | null> {
    return (await this.seeds?.seedFor(work)) ?? null;
  }

  /** Resolves once every pool return started so far has finished: a reset waits on it before undoing a project's links, and tests do. */
  async poolSettled(): Promise<void> {
    await this.pool?.settled();
  }

  /** The idle trees in the pool (tests and diagnostics). */
  pooledTrees(): string[] {
    return this.pool?.idle() ?? [];
  }

  /**
   * Boot: finish deleting what a quit interrupted. Never throws; what
   * cannot be deleted now is tried again at the next boot.
   */
  sweepTrash(): void {
    void this.deleteTrash();
  }

  /**
   * Deletes everything in the trash, once each working copy retired so far
   * has left the pool for it or stayed, what an earlier try could not
   * delete included; the answer is what still refuses. A purge waits on it,
   * so it can say so where the person asked.
   */
  async emptyTrash(): Promise<unknown[]> {
    await this.poolSettled();
    await this.deletionsSettled();
    return this.deleteTrash();
  }

  private async deleteTrash(): Promise<unknown[]> {
    let entries: string[];
    try {
      entries = readdirSync(this.paths.worktreeTrashDir);
    } catch {
      return [];
    }
    const refusals = await Promise.all(
      entries.map((entry) => this.deleteInBackground(join(this.paths.worktreeTrashDir, entry))),
    );
    return refusals.flat();
  }

  async deletionsSettled(): Promise<void> {
    await Promise.all([...this.deletions]);
  }

  private async moveToTrash(cwd: string): Promise<string | null> {
    // Only a tree the app made (`createTaskWorktree`) moves aside; anything
    // else takes the in-place route, where git checks it is a worktree.
    if (!cwd || dirname(resolve(cwd)) !== resolve(this.paths.worktreesDir)) return null;
    if (!existsSync(cwd)) return null;
    const target = join(
      this.paths.worktreeTrashDir,
      `${basename(cwd)}-${randomUUID().slice(0, 8)}`,
    );
    try {
      await mkdir(this.paths.worktreeTrashDir, { recursive: true });
      await renameUnlocking(cwd, target);
      return target;
    } catch {
      return null;
    }
  }

  /** Out of its path in one rename, deleted in the background; in place when the rename fails. */
  private async discardDir(dir: string): Promise<void> {
    if (!existsSync(dir)) return;
    const target = join(
      this.paths.worktreeTrashDir,
      `${basename(dir)}-${randomUUID().slice(0, 8)}`,
    );
    try {
      await mkdir(this.paths.worktreeTrashDir, { recursive: true });
      await renameUnlocking(dir, target);
    } catch {
      await removeInPlace(dir);
      return;
    }
    void this.deleteInBackground(target);
  }

  /**
   * Deletes a folder already moved into the trash, below the UI; what a
   * quit leaves behind is swept at the next boot. A closed task's leftover
   * files take this way too (`../tasks/closedTaskFiles.ts`). The answer,
   * which never rejects, is what refused: it stays in the trash for the
   * next boot's sweep, and a caller the person asked for the delete says it.
   */
  deleteInBackground(dir: string): Promise<unknown[]> {
    const standIn = this.options.deleteTree;
    const deletion: Promise<unknown[]> = (
      standIn
        ? standIn(dir).then(
            () => [],
            (refused: unknown) => [refused],
          )
        : deleteTree(dir)
    )
      .then((refusals) => {
        if (refusals.length > 0)
          console.warn(
            `[workspace] ${dir} could not be deleted whole; the next start tries again:`,
            refusals[0],
          );
        return refusals;
      })
      .finally(() => {
        this.deletions.delete(deletion);
      });
    this.deletions.add(deletion);
    return deletion;
  }
}

/**
 * `rm -rf` below the UI (../utilityQos.ts), which goes on past what refuses,
 * then in process for what it left and where there is no `rm`.
 */
export async function deleteTree(dir: string): Promise<unknown[]> {
  const command = atUtilityQos("rm", ["-rf", dir]);
  try {
    await execFileAsync(command.file, command.args);
    return [];
  } catch {
    return removeUnlocking(dir);
  }
}

/** Deletes a folder where it stands, read-only folders in it included, or throws what refuses. */
async function removeInPlace(dir: string): Promise<void> {
  const refusals = await removeUnlocking(dir);
  if (refusals.length > 0) throw refusals[0];
}

/** What `rehearseMovingWorktree` reads: a refusal, a branch tip to read where `head` is, or nothing that refuses. */
export type WorktreeRehearsal =
  | {
      refused: { kind: "path" | "branch"; text: string; said?: SaidPart | undefined };
      unread?: undefined;
    }
  | { unread: { branch: string; tip: string }; refused?: undefined }
  | { refused?: undefined; unread?: undefined };

async function branchExists(repo: string, branch: string): Promise<boolean> {
  try {
    await git(repo, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
}

/** The last meaningful line of a failed install, for a timeline-sized reason. */
function installError(caught: unknown): string {
  const failure = caught as { stderr?: string; message?: string; killed?: boolean };
  if (failure.killed) return "timed out";
  const lines = `${failure.stderr ?? ""}\n${failure.message ?? ""}`
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const reason = lines.find((line) => /ERR_|error/i.test(line)) ?? lines.at(-1) ?? "unknown error";
  return reason.length > 200 ? `${cutText(reason, 200)}...` : reason;
}
