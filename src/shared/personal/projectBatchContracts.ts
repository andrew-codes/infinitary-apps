/** A task in a project's batch: its key (null for a task no longer recorded) and title. */
export type PanelBatchTask = { taskId: string; key: string | null; title: string };

/**
 * The open batch's checks as the app's last pass read them, at its
 * version: counted by state, with the names `failed` counts. Kept in memory,
 * so it is null after a restart until the next pass reads it.
 */
export type PanelBatchChecks = {
  head: string;
  at: number;
  /** Checks that passed; a skipped one is counted nowhere. */
  passed: number;
  /** Checks that failed, each name once; every one that did not pass while `cancelled` is absent. */
  failed: number;
  /** Checks cancelled before they finished; absent where they are not told apart from the failed. */
  cancelled?: number;
  /** Queued or running. */
  running: number;
  /**
   * Of `running`, the checks their CI has not started, waiting in its own
   * queue, and since when the first waited (epoch ms). Absent with none,
   * and from an older home.
   */
  queued?: number;
  queuedSince?: number;
  failedNames: string[];
};

/**
 * One project on batched pull requests, as `batches.list` gives it
 * (docs/forge.md, "The Batches panel"). Times are epoch milliseconds.
 */
export type PanelBatchRepo = {
  repoId: string;
  name: string;
  /** The project it belongs to, as `view.focusedProjectId` names it. */
  projectId: string | null;
  /** Where the project lives, in the host's own name (GitHub), or null. */
  place: string | null;
  /** The batch gap in minutes, or null for none. */
  gap: number | null;
  /** When the next batch may form under the gap, or null for at once. */
  nextBatchAt: number | null;
  /** When the captain paused new batches, or null while they form; absent from a home before batch controls. */
  paused?: number | null;
  /** Since when a Start now waits for its batch to open; absent with none, or from an older home. */
  starting?: number;
  /** The last Start now, when it started no batch, and why in the captain's language. */
  startFailed?: { at: number; reason: string };
  /** Waiting-line practice ran against a verified snapshot of the currently held batch. */
  practiceOnHeld?: boolean;
  /** Waiting-line practice ran against the early run's commit of the stale held batch ahead. */
  practiceOnTrial?: boolean;
  /** When what the line reads was last read, while no newer check has replaced that saved result. */
  practiceAt?: number;
  /** The approved changes waiting, in approval order. */
  line: (PanelBatchTask & {
    at: number;
    afterKey: string | null;
    fix: boolean;
    practice?: "fits" | "rebuilding" | "waiting-repair";
    practiceAheadKey?: string | null;
    /** Key of the unmerged change practice skipped it for, with no `practice` result of its own. */
    practiceWaitsKey?: string;
    /** It clashes on the early run's commit, with no `practice` result of its own. */
    practiceClashes?: boolean;
    /** No reading: the open batch ahead is stale with no early run to count on. */
    practiceWaitsBatch?: boolean;
    /** The branch work goes into, which it clashes with while no crewmate rebuilds it. */
    practiceClashesWith?: string;
    /** Key of the change ahead it clashes with while no crewmate rebuilds it. */
    practiceClashesKey?: string;
    /** Its first try is under way: it has no result to show yet. */
    practiceTrying?: boolean;
    /** Why the batch cannot take it as approved, in the words `leftOut` says a reason in. */
    practiceRefused?: string;
    /** Its pushed branch is no longer at the approved version. */
    practiceMoved?: boolean;
  })[];
  open: {
    number: number | null;
    url: string | null;
    /** Its version, which `project-batch-control`'s stop names. */
    head?: string;
    since: number;
    members: PanelBatchTask[];
    hold: {
      reason: "checks" | "merge-way" | "rules";
      at: number;
      /** Every check that did not pass: the failed first, in the order they ended, then the cancelled. */
      checks: string[];
      /** Of `checks`, the cancelled; absent where it is not known which is which. */
      cancelled?: string[];
      /** The check that failed before every other; absent where the host does not say. */
      firstFailed?: string;
      detail: string | null;
      /**
       * The host never said how its merge ended, and its pull request is still open there:
       * not confirmed, never refused. Absent otherwise, and from an older home.
       */
      unconfirmed?: true;
    } | null;
    /** In the host's own merge queue. */
    queued: boolean;
    /** Its members changed: it is combined again. */
    stale: boolean;
    /** The declared fixes for its hold, by key. */
    fixKeys: string[];
    /**
     * Ready to merge, the members whose crewmates have not yet answered your newer words, each
     * since the batch first waited for it; absent with none, and from an older home.
     */
    waits?: (PanelBatchTask & { since: number })[];
    /**
     * Its checks passed at its version with nothing holding it: since when, how many merges the
     * host failed since, and the host's words for the last. Absent while its checks run or it is
     * held, and from an older home.
     */
    merging?: { since: number; tries: number; said: string | null };
    checks: PanelBatchChecks | null;
    /**
     * The task repairing its hold: the one recorded as its repair, or a held batch of one's own
     * change (`own`); `fixing` when it declared it the hold's fix. Null with neither, or unheld.
     */
    repair:
      | (PanelBatchTask & {
          own: boolean;
          fixing: boolean;
          /** The open review, or repair assessment, of its task; absent from an older home. */
          review?: PanelBatchTask | null;
        })
      | null;
    /** It waits for its repair's fix after changes were sent back. */
    awaitsFix: boolean;
    /** Its repair declared that a rerun passed the failed checks at its version. */
    passed: boolean;
    /** The failed checks that declaration names; absent with none, or from an older home. */
    passedChecks?: string[];
    /** A declared fix joins it at the next pass; absent from an older home. */
    fixJoins?: boolean;
    checkingFix: PanelBatchTask | null; // the declared fix its checks run with before approval
    /**
     * The early run with a declared fix while it stands, failed or passed included: when its
     * commit was pushed and how its checks last read; absent from an older home.
     */
    fixRun?: (PanelBatchTask & { since: number; outcome: "running" | "failed" | "passed" }) | null;
  } | null;
  /** The changes left out: why, the change ahead each clashes with, and what says its next step. */
  leftOut: (PanelBatchTask & {
    reason: string;
    aheadKey: string | null;
    /** The open review, or repair assessment, of its task. */
    review: PanelBatchTask | null;
    /** Its kept approval covers a newer version, which goes in line once its checks pass. */
    rejoins: boolean;
    /** An outside pull request its kept approval merges alone. */
    alone: boolean;
  })[];
  /** The batches that ended in the last day, oldest first. */
  finished: {
    number: number;
    url: string | null;
    formed: number;
    ended: number;
    outcome: "merged" | "closed";
    /** Closed by the captain's Stop. */
    stopped?: boolean;
    /** How many times it was held. */
    holds: number;
    members: PanelBatchTask[];
  }[];
};

/** `batches.list`'s answer: each project on batched pull requests, or whose record still holds a batch. */
export type PanelBatches = { repos: PanelBatchRepo[] };
