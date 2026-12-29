import type { BatchChange } from "@shared/batches";
import type { RepoView } from "@shared/repos";
import type { Forge } from "../forge";
import type { CombineInput, MergedBase } from "./combine";
import type { UnnamedBase } from "./unnamedBases";

/** What a project's batches read of the tasks whose changes they carry: approvals, what each was built on, stories. */
export type TaskReads = {
  /** Whether a task's approval still stands at this version: only approved work merges. */
  approved: (
    taskId: string,
    head: string,
    repo: RepoView,
  ) => boolean | "former-address" | "checking";
  /**
   * The newer version a task's kept approval covers once an accepted repair carried it from
   * `head` (a declared conflict repair): the line still holds `head` until that version is
   * enqueued, so `approved` at `head` alone reads the approval as ended. Absent, none is.
   */
  repairedTo?: (taskId: string, head: string) => string | undefined;
  /**
   * One reading of every change's approval, as a pass over the line and the open batch takes it:
   * what each `approved` answer reads of the records, settings and projects is read once for the
   * whole reading (`TaskService.readProjection`). Absent, each answer reads its own.
   */
  readApprovals?: <T>(read: () => T) => T;
  /**
   * What `approved` reads for every kept approval after a start, while it is still being read
   * ahead off the main thread: a pass waits for it. Absent or undefined, there is none to wait for.
   */
  approvalsRead?: () => Promise<void> | undefined;
  /**
   * Whether the approval covering a task's version holds the captain's newer words its crewmate
   * has not yet answered (FI3-662): the batch keeps it, and its last look sends no merge while
   * one does (docs/forge.md, "Words to a change's crewmate"). Absent, no words hold a batch.
   */
  guidanceHolds?: (taskId: string, head: string, repo: RepoView) => boolean;
  /** The exact own approval for a queued candidate, including its current generation. */
  rebuildApproval?: (
    change: BatchChange,
    repo: RepoView,
  ) => { id: string; generation: number } | undefined;
  /** Whether a task is still open: a closed task's receipts and notes are dropped. */
  live: (taskId: string) => boolean;
  /**
   * The open task of `repo` whose own branch is `branch`, where one is: a pull request stacked
   * on that branch while no change in the line or the open batch has it reads as waiting for
   * that task (`BatchPractice`). Absent, none is known.
   */
  branchTask?: (repo: RepoView, branch: string) => string | undefined;
  /**
   * The approved version a task's work merged at, once it closed done. A
   * change built on its approved version then joins with no base left to
   * wait for, checked against that version. Absent, none is merged.
   */
  merged?: (taskId: string) => string | undefined;
  /**
   * For a change built on another task's approved version (`after`) whose
   * task closed without merging: the version it was built on and the newest
   * version that task's approval covered, which the batch must not carry.
   * Absent, none is.
   */
  unmergedBase?: (change: BatchChange) => readonly string[] | undefined;
  /**
   * For a change built on another task's approved version whose task merged:
   * that task's other versions the change's branch may still carry
   * (`CombineInput.mergedBase`). Absent, none is known.
   */
  mergedBase?: (change: BatchChange) => MergedBase | undefined;
  /**
   * Every version the record names of the task a change was built on
   * (`CombineInput.parentVersions`). Absent, none is known.
   */
  parentVersions?: CombineInput["parentVersions"];
  /**
   * For a change in line that names no task it was built on: the other task
   * whose version its branch holds, and that task's branch, read from git and
   * the task record (`UnnamedBases`). Null once its branch is gone or elsewhere;
   * throws when the read fails, which ends a combine. Absent, none is known.
   */
  unnamedBase?: (change: BatchChange, repo: RepoView) => Promise<UnnamedBase | undefined | null>;
  stackReplay?: (
    repo: RepoView,
    child: BatchChange,
    parent: BatchChange,
  ) => ReturnType<NonNullable<CombineInput["stackReplay"]>>;
  /** A member's story as the batch's pull request shows it, with the words around it. */
  story: (
    member: BatchChange,
    forge: Forge,
  ) => Promise<{ region: string; projectText: string } | undefined>;
};
