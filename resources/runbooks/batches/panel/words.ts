import type { PanelBatchRepo, PanelBatchTask, PanelTaskRow } from "@infinitary/contracts";
import * as m from "./messages.generated";

/**
 * The Batches panel's words for a batch's state, its times and its counts,
 * from one owner for the rail and the details card.
 */

type Open = NonNullable<PanelBatchRepo["open"]>;

/**
 * What the open batch is doing now: `merging` once its checks passed at its version with
 * nothing holding it (#1941), so a batch whose merge keeps failing never reads as checking.
 */
export type BatchState = "held" | "queued" | "combining" | "opening" | "merging" | "checking";

export function stateOf(open: Open): BatchState {
  if (open.hold) return "held";
  if (open.queued) return "queued";
  if (open.stale) return "combining";
  if (open.number === null) return "opening";
  if (open.merging) return "merging";
  return "checking";
}

/**
 * Who has a held batch's next step (docs/forge.md, "A held batch"): the crew
 * while something moves it or a rerun declaration names every check the hold
 * names now, the captain while its repair waits on a card of theirs or a
 * setting refuses the merge, a rule, no one, or `stalled` while a repair is
 * recorded but nothing moves it. A copy of `batchHoldState` in
 * src/shared/batches.ts, since a panel imports only its own files; a test
 * holds the two equal.
 */
export type HoldState =
  | "repairing"
  | "own"
  | "fixing"
  | "sent-back"
  | "passed"
  | "approve"
  | "card"
  | "setting"
  | "rule"
  | "none"
  | "stalled";

/** The facts `holdState` reads, as `BatchHoldFacts` names them. */
export type HoldFacts = {
  reason: "checks" | "merge-way" | "rules";
  checks: readonly string[];
  repair: { own: boolean; fixing: boolean } | null;
  awaitsFix: boolean;
  passed: readonly string[] | null;
  checksRun: boolean;
  fixJoins: boolean;
  reviewing: boolean;
  task: {
    status: string;
    activity: string | null;
    waiting: boolean;
    waitingCardId: string | null;
    waitingCardMerges?: boolean;
  } | null;
};

export function holdState(facts: HoldFacts): HoldState {
  if (facts.reason === "merge-way") return "setting";
  if (facts.reason === "rules") return "rule";
  const declared = facts.passed;
  if (declared && facts.checks.every((check) => declared.includes(check))) return "passed";
  const { repair, task } = facts;
  if (!repair || task?.status === "done" || task?.status === "dropped") return "none";
  if (task?.waitingCardId) return task.waitingCardMerges ? "approve" : "card";
  const works =
    task === null ||
    task.waiting ||
    facts.reviewing ||
    (task.status === "active" && (task.activity === "running" || task.activity === "starting"));
  if (!works && !facts.checksRun && !facts.fixJoins) return "stalled";
  if (facts.awaitsFix) return "sent-back";
  if (repair.fixing) return "fixing";
  return repair.own ? "own" : "repairing";
}

/** Whether the crew has the hold, so nothing is asked of the captain. */
export function crewHolds(state: HoldState): boolean {
  return (
    state === "repairing" ||
    state === "own" ||
    state === "fixing" ||
    state === "sent-back" ||
    state === "passed"
  );
}

/** The standing waits on a task's board row that end by themselves, so its crewmate is waiting, not stopped. */
export function waitsByItself(waits: readonly { kind: string }[] | undefined): boolean {
  return (waits ?? []).some((wait) => wait.kind !== "decision" && wait.kind !== "backlog");
}

/**
 * The facts `holdState` reads of a held open batch and the board's open rows,
 * or null rows before the board is read: then the repair's state is unknown;
 * once read, a repair the board does not list is closed, since it lists every
 * open task. Checks not read yet are unknown, never none running. The
 * repair's open review moves it only while at work, waiting on something that
 * ends by itself, or with a card up: an idle review kept for proof moves
 * nothing. A copy of
 * `batchHoldFactsOf` in src/shared/batches.ts; a test holds the two equal.
 */
export function holdFactsOf(
  open: Open,
  hold: NonNullable<Open["hold"]>,
  rows: readonly PanelTaskRow[] | null,
): HoldFacts {
  const repair = open.repair;
  const row = repair ? rows?.find((task) => task.id === repair.taskId) : undefined;
  const review = repair?.review;
  const reviewRow = review ? rows?.find((task) => task.id === review.taskId) : undefined;
  return {
    reason: hold.reason,
    checks: hold.checks,
    repair: repair ? { own: repair.own, fixing: repair.fixing } : null,
    awaitsFix: open.awaitsFix,
    passed: open.passed ? (open.passedChecks ?? hold.checks) : null,
    checksRun: open.checks === null || open.checks.running > 0,
    fixJoins: open.fixJoins === true,
    reviewing:
      reviewRow !== undefined &&
      (reviewRow.waitingCardId !== null ||
        waitsByItself(reviewRow.waits) ||
        (reviewRow.status === "active" &&
          (reviewRow.activity === "running" || reviewRow.activity === "starting"))),
    task: row
      ? {
          status: row.status,
          activity: row.activity,
          waiting: waitsByItself(row.waits),
          waitingCardId: row.waitingCardId,
          ...(row.waitingCardMerges ? { waitingCardMerges: true } : {}),
        }
      : rows && repair
        ? { status: "done", activity: null, waiting: false, waitingCardId: null }
        : null,
  };
}

/** An open batch's hold state from the board's open rows; null while it is not held. */
export function holdOf(open: Open, rows: readonly PanelTaskRow[] | null): HoldState | null {
  return open.hold ? holdState(holdFactsOf(open, open.hold, rows)) : null;
}

/** Whether the captain's next step is in Settings: a setting, a rule, no repair or nothing moving it. */
export function answersInSettings(state: HoldState | null): boolean {
  return state === "setting" || state === "rule" || state === "none" || state === "stalled";
}

/** Whether no one moves a held batch: no repair, or a repair with nothing moving the batch. Its failures are red. */
export function noOneMoves(state: HoldState): boolean {
  return state === "none" || state === "stalled";
}

/** Whether a hold's sentence names its repair by key. */
export function namesRepair(state: HoldState): boolean {
  return crewHolds(state)
    ? state !== "passed"
    : state === "approve" || state === "card" || state === "stalled";
}

/** The dot's tone for a state, and for a hold who has it. */
export function toneOf(open: Open, hold: HoldState | null = null): "busy" | "danger" | "warn" | "ok" | "idle" {
  const state = stateOf(open);
  if (state === "held") {
    const held = hold ?? (open.hold?.reason === "checks" ? "none" : "rule");
    if (crewHolds(held)) return "busy";
    return noOneMoves(held) ? "danger" : "warn";
  }
  if (state === "combining" || state === "opening") return "idle";
  // A merge the host keeps failing asks for attention, though the app keeps trying.
  if (state === "merging" && (open.merging?.tries ?? 0) > 0 && !open.waits?.length) return "warn";
  return "busy";
}

/**
 * Where the early run with a held batch's declared fix stands: its checks
 * running, still running after one failed, failed or passed. `running-failed`
 * needs the batch's reading at the run's own commit, which is any reading not
 * at the held version (`Batches.checksReading`).
 */
export type FixRunPhase = "running" | "running-failed" | "failed" | "passed";

/**
 * The early run with a held batch's declared fix, or null with none: its
 * fix, when its commit was pushed and where it stands. An older home sends
 * only `checkingFix`, which names a run that has not failed, with no time.
 */
export function fixRunOf(
  open: Open,
): { fix: PanelBatchTask; since: number | null; phase: FixRunPhase } | null {
  const run =
    open.fixRun ??
    (open.checkingFix ? { ...open.checkingFix, since: null, outcome: "running" as const } : null);
  if (!run) return null;
  const { since, outcome, ...fix } = run;
  const atRun = open.checks !== null && open.checks.head !== open.head;
  const phase: FixRunPhase =
    outcome === "failed"
      ? atRun && (open.checks?.running ?? 0) > 0
        ? "running-failed"
        : "failed"
      : outcome;
  return { fix, since, phase };
}

/** Whether the early run with a held batch's fix still has checks running. */
export function fixRunActive(open: Open): boolean {
  const phase = fixRunOf(open)?.phase;
  return phase === "running" || phase === "running-failed";
}

/** A held batch's sentence: who has the hold, with the repair's key where `{key}` stands. */
export function holdSentence(open: Open, hold: HoldState): string {
  const key = open.repair ? taskName(open.repair) : "";
  switch (hold) {
    case "repairing":
      return m.batchesPanelWhoRepairing({ key });
    case "own":
      return m.batchesPanelWhoOwn({ key });
    case "fixing":
      switch (fixRunOf(open)?.phase) {
        case "running":
          return m.batchesPanelWhoFixRunning({ key });
        case "running-failed":
          return m.batchesPanelWhoFixRunningFailed({ key });
        case "failed":
          return m.batchesPanelWhoFixFailed({ key });
        case "passed":
          return m.batchesPanelWhoFixPassed({ key });
        default:
          return m.batchesPanelWhoFixing({ key });
      }
    case "sent-back":
      return m.batchesPanelWhoSentBack({ key });
    case "passed": {
      const running = open.checks?.running ?? 0;
      return running > 0
        ? m.batchesPanelWhoPassedRunning({ count: running })
        : m.batchesPanelWhoPassed();
    }
    case "approve":
      return m.batchesPanelWhoApprove({ key });
    case "card":
      return m.batchesPanelWhoCard({ key });
    case "setting":
      // Before `detail`, which an unconfirmed hold carries too: the host never refused that merge.
      if (open.hold?.unconfirmed) return m.batchesPanelWhoUnconfirmed();
      return open.hold?.detail ? m.batchesPanelWhoRefused() : m.batchesPanelWhoNoWay();
    case "rule":
      return m.batchesPanelWhoRule();
    case "none":
      return m.batchesPanelWhoNone();
    case "stalled":
      return m.batchesPanelWhoStalled({ key });
  }
}

/** The details card's line for the early run with the fix, by where it stands. */
export function fixRunLine(open: Open): string | null {
  const run = fixRunOf(open);
  if (!run) return null;
  const key = taskName(run.fix);
  switch (run.phase) {
    case "running":
      return m.batchesPanelCheckingFix({ key });
    case "running-failed":
      return m.batchesPanelFixRunRunningFailed({ key });
    case "failed":
      return m.batchesPanelFixRunFailed({ key });
    case "passed":
      return m.batchesPanelFixRunPassed({ key });
  }
}

/** A span of time as the rail says it: `49m`, `1h 26m`. */
export function took(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  return minutes < 60
    ? m.batchesPanelMinutes({ count: minutes })
    : m.batchesPanelHours({
        hours: String(Math.floor(minutes / 60)),
        minutes: String(minutes % 60),
      });
}

/** A clock time in the frame's language: `3:18 PM`. */
export function clock(at: number): string {
  const lang = (typeof document === "undefined" ? "" : document.documentElement.lang) || "en";
  return new Date(at).toLocaleTimeString(lang, { hour: "numeric", minute: "2-digit" });
}

/**
 * The open batch's short state, with how long it has held it: `checking 49m`;
 * a hold says who has it: `repairing 5m`, `needs you 5m`, `held 5m`.
 */
export function stateShort(open: Open, now: number, hold: HoldState | null = null): string {
  switch (stateOf(open)) {
    case "held": {
      const duration = took(now - (open.hold?.at ?? now));
      if (hold === "passed") return m.batchesPanelRerunPassed();
      // While the run with the fix has checks running, the clock is that run's, from its push;
      // an older home sends no push time, so its clock stays the hold's.
      const since = fixRunOf(open)?.since ?? null;
      if (hold && crewHolds(hold) && fixRunActive(open) && since !== null)
        return m.batchesPanelCheckingFixFor({ duration: took(now - since) });
      if (hold && crewHolds(hold)) return m.batchesPanelRepairing({ duration });
      if (hold === "approve" || hold === "card" || hold === "setting")
        return m.batchesPanelNeedsYou({ duration });
      return m.batchesPanelHeld({ duration });
    }
    case "queued":
      return m.batchesPanelInQueue();
    case "combining":
      return m.batchesPanelCombining();
    case "opening":
      return m.batchesPanelOpening();
    case "merging":
    case "checking": {
      // Ready to merge, it waits for a member's crewmate to answer the captain's newer words.
      const wait = open.waits?.[0];
      if (wait)
        return m.batchesPanelWaitsForWords({ key: taskName(wait), duration: took(now - wait.since) });
      return open.merging
        ? m.batchesPanelMerging({ duration: took(now - open.merging.since) })
        : m.batchesPanelChecking({ duration: took(now - open.since) });
    }
  }
}

/** The open batch's state in full words, for the details card. */
export function stateFull(open: Open): string {
  const hold = open.hold;
  if (hold) {
    const since = clock(hold.at);
    if (hold.reason === "rules") return m.batchesPanelHoldRules({ time: since });
    if (hold.reason === "merge-way")
      return hold.unconfirmed
        ? m.batchesPanelHoldUnconfirmed({ time: since })
        : hold.detail
          ? m.batchesPanelHoldRefused({ time: since, detail: hold.detail })
          : m.batchesPanelHoldMergeWay({ time: since });
    return m.batchesPanelHoldChecks({ time: since });
  }
  switch (stateOf(open)) {
    case "queued":
      return m.batchesPanelStateQueue();
    case "combining":
      return m.batchesPanelStateCombining();
    case "opening":
      return m.batchesPanelStateOpening();
    default: {
      const wait = open.waits?.[0];
      if (wait) return m.batchesPanelStateWaitsForWords({ key: taskName(wait), time: clock(wait.since) });
      const merging = open.merging;
      if (!merging) return m.batchesPanelStateChecking({ time: clock(open.since) });
      return merging.tries > 0
        ? m.batchesPanelStateMergeFailing({
            time: clock(merging.since),
            count: merging.tries,
            detail: merging.said ?? "",
          })
        : m.batchesPanelStateMerging({ time: clock(merging.since) });
    }
  }
}

/** The open batch's name alone, for a card that says its changes in a fold of their own. */
export function batchName(number: number | null): string {
  return number === null
    ? m.batchesPanelNewBatch()
    : m.batchesPanelBatchName({ number: String(number) });
}

/** A batch's title: `Batch #1795 · 16 changes`, or a new one before its pull request. */
export function batchTitle(number: number | null, count: number): string {
  return number === null
    ? m.batchesPanelNewBatchTitle({ count })
    : m.batchesPanelBatchTitle({ number: String(number), count });
}

/** A task as a chip or a list names it: its key, or its title when it has no key. */
export function taskName(task: { key: string | null; title: string }): string {
  return task.key ?? task.title;
}

/** What a repository shows: anything in line, open, left out or ended in the last day, or a pause. */
export function showsAny(repo: PanelBatchRepo): boolean {
  return (
    showsLine(repo) ||
    repo.open !== null ||
    repo.leftOut.length > 0 ||
    repo.finished.length > 0
  );
}

/** Whether the waiting row shows: for the line, or for a control on it that still stands or failed. */
export function showsLine(repo: PanelBatchRepo): boolean {
  return (
    repo.line.length > 0 ||
    repo.paused != null ||
    repo.starting !== undefined ||
    repo.startFailed !== undefined
  );
}

/** Why the last Start now started no batch. */
export function startFailedLine(failed: NonNullable<PanelBatchRepo["startFailed"]>): string {
  return m.batchesPanelStartFailed({ time: clock(failed.at), reason: failed.reason });
}

/** Why the changes in line wait, in short: a start under way, the open batch, or the gap's next batch. */
export function waitShort(repo: PanelBatchRepo): string | undefined {
  if (repo.starting !== undefined) return m.batchesPanelStarting();
  if (repo.open?.number) return m.batchesPanelAfter({ number: String(repo.open.number) });
  if (repo.nextBatchAt !== null) return m.batchesPanelNext({ time: clock(repo.nextBatchAt) });
  return undefined;
}

/**
 * The waiting row's counts: how many fit, are rebuilding, wait on an earlier
 * repair, wait for another change named by its key, clash with another change
 * named by its key or with the branch work goes into, changed since approval,
 * can't join as approved, are being tried now, or are not checked yet, with a
 * held batch's declared fix named by its key, so every change in line is counted
 * once and the parts add up to the row's total. A declared fix is never
 * practiced, whichever batch takes it, so it is not counted as unchecked. A
 * saved result ends with how long ago it was last read, until a check of this
 * app run replaces it. Empty when nothing waits. The details card says which snapshot
 * practice read in a note of its own, so it asks for no `snapshot` marker.
 */
export function practiceSummary(repo: PanelBatchRepo, snapshot = true, now = Date.now()): string[] {
  let fits = 0;
  let rebuilding = 0;
  let waitingRepair = 0;
  let clashes = 0;
  let waitsBatch = 0;
  let moved = 0;
  let refused = 0;
  let trying = 0;
  let unchecked = 0;
  const waitsFor = new Map<string, number>();
  const clashesKey = new Map<string, number>();
  const clashesWith = new Map<string, number>();
  const fixes: string[] = [];
  const batch = waitedBatch(repo);
  for (const change of repo.line) {
    if (change.fix) fixes.push(taskName(change));
    else if (change.practice === "fits") fits++;
    else if (change.practice === "rebuilding") rebuilding++;
    else if (change.practice === "waiting-repair") waitingRepair++;
    else if (change.practiceWaitsKey)
      waitsFor.set(change.practiceWaitsKey, (waitsFor.get(change.practiceWaitsKey) ?? 0) + 1);
    else if (change.practiceClashes) clashes++;
    else if (change.practiceClashesKey)
      clashesKey.set(
        change.practiceClashesKey,
        (clashesKey.get(change.practiceClashesKey) ?? 0) + 1,
      );
    else if (change.practiceClashesWith)
      clashesWith.set(
        change.practiceClashesWith,
        (clashesWith.get(change.practiceClashesWith) ?? 0) + 1,
      );
    else if (change.practiceMoved) moved++;
    else if (change.practiceRefused) refused++;
    else if (change.practiceTrying) trying++;
    else if (change.practiceWaitsBatch && batch) waitsBatch++;
    else unchecked++;
  }
  const parts: string[] = [];
  if (fits > 0) parts.push(m.batchesPanelPracticeFits({ count: fits }));
  if (rebuilding > 0) parts.push(m.batchesPanelPracticeRebuilding({ count: rebuilding }));
  if (waitingRepair > 0) parts.push(m.batchesPanelPracticeWaitingRepair({ count: waitingRepair }));
  for (const [key, count] of waitsFor) parts.push(m.batchesPanelPracticeWaitsFor({ count, key }));
  if (clashes > 0) parts.push(m.batchesPanelPracticeClashes({ count: clashes }));
  for (const [key, count] of clashesKey)
    parts.push(m.batchesPanelPracticeClashesKey({ count, key }));
  for (const [branch, count] of clashesWith)
    parts.push(m.batchesPanelPracticeClashesWith({ count, branch }));
  if (moved > 0) parts.push(m.batchesPanelPracticeMoved({ count: moved }));
  if (refused > 0) parts.push(m.batchesPanelPracticeRefused({ count: refused }));
  if (waitsBatch > 0 && batch)
    parts.push(
      batch.held
        ? m.batchesPanelPracticeWaitsBatchRepair({ count: waitsBatch, number: batch.number })
        : m.batchesPanelPracticeWaitsBatchCombine({ count: waitsBatch, number: batch.number }),
    );
  if (trying > 0) parts.push(m.batchesPanelPracticeTrying({ count: trying }));
  if (unchecked > 0) parts.push(m.batchesPanelPracticeUnchecked({ count: unchecked }));
  if (fixes.length > 0) parts.push(m.batchesPanelFix({ keys: fixes.join(", ") }));
  if (parts.length === 0) return parts;
  if (snapshot && repo.practiceOnTrial) parts.push(m.batchesPanelPracticeOnTrial());
  else if (snapshot && repo.practiceOnHeld) parts.push(m.batchesPanelPracticeOnHeld());
  if (repo.practiceAt !== undefined)
    parts.push(m.batchesPanelPracticeCheckedAgo({ duration: took(now - repo.practiceAt) }));
  return parts;
}

/**
 * The stale open batch the waiting line waits on (`practiceWaitsBatch`), by its number and
 * whether it is held; null while it has no pull request number to name.
 */
function waitedBatch(repo: PanelBatchRepo): { number: string; held: boolean } | null {
  const open = repo.open;
  return open?.number != null ? { number: String(open.number), held: Boolean(open.hold) } : null;
}

/**
 * Whether a declared fix in line waits for the next batch: the held batch's version passed its
 * checks and a rule or the project's allowed merges hold it, so the home answers that no fix
 * joins it (`fixJoins`). A merge the host refused (`detail`) is never sent again at that
 * version, and a batch that waits for another repair's fix (`awaitsFix`) takes every approved
 * fix with that one, so the home can answer the same for either while the held batch still
 * takes the fix.
 */
function fixGoesNext(open: PanelBatchRepo["open"]): boolean {
  const hold = open?.hold;
  return (
    open?.number != null &&
    (hold?.reason === "rules" || (hold?.reason === "merge-way" && !hold.detail)) &&
    !open.awaitsFix &&
    open.fixJoins === false
  );
}

/**
 * One change in line as the details card's columns say it: how it stands for the next batch, with
 * its dot (`kind` names it for the row's hook), and when it joins a batch. A stacked change joins
 * right behind the change it is built on, which is all its column says, as the open batch's
 * number, a pause or the gap's time says it for the rest; a change practice holds back for
 * another change or the stale batch joins once checked, a clash once rebuilt, and one that changed
 * since its approval once its new version is approved. One the batch cannot take joins none: its
 * reason says what it needs.
 */
export type WaitCells = {
  kind:
    | "fix"
    | "fits"
    | "rebuilding"
    | "waiting-repair"
    | "waits-for"
    | "clashes"
    | "clashes-change"
    | "clashes-branch"
    | "moved"
    | "refused"
    | "waits-batch"
    | "trying"
    | "unchecked";
  state: string;
  tone: "ok" | "busy" | "warn" | "idle" | "ring";
  joins: string;
};

export function waitCells(repo: PanelBatchRepo, change: PanelBatchRepo["line"][number]): WaitCells {
  const joins = change.afterKey
    ? m.batchesPanelJoinsBehind({ key: change.afterKey })
    : repo.paused != null
      ? m.batchesPanelJoinsPaused()
      : repo.open?.number
        ? m.batchesPanelJoinsAfterBatch({ number: String(repo.open.number) })
        : repo.nextBatchAt !== null
          ? clock(repo.nextBatchAt)
          : m.batchesPanelJoinsNext();
  if (change.fix)
    return {
      kind: "fix",
      state: m.batchesPanelChangeFix(),
      tone: "ok",
      joins: fixGoesNext(repo.open) ? joins : m.batchesPanelJoinsHeld(),
    };
  if (!change.practice && change.practiceWaitsKey)
    return {
      kind: "waits-for",
      state: m.batchesPanelChangeWaitsFor({ key: change.practiceWaitsKey }),
      tone: "idle",
      joins: m.batchesPanelJoinsChecked(),
    };
  const batch = waitedBatch(repo);
  if (!change.practice && change.practiceClashes && batch)
    return {
      kind: "clashes",
      state: m.batchesPanelChangeClashesTrial({ number: batch.number }),
      tone: "warn",
      joins: m.batchesPanelJoinsRebuilt(),
    };
  if (!change.practice && change.practiceClashesKey)
    return {
      kind: "clashes-change",
      state: m.batchesPanelChangeClashesKey({ key: change.practiceClashesKey }),
      tone: "warn",
      joins: m.batchesPanelJoinsRebuilt(),
    };
  if (!change.practice && change.practiceClashesWith)
    return {
      kind: "clashes-branch",
      state: m.batchesPanelChangeClashesWith({ branch: change.practiceClashesWith }),
      tone: "warn",
      joins: m.batchesPanelJoinsRebuilt(),
    };
  if (!change.practice && change.practiceMoved)
    return {
      kind: "moved",
      state: m.batchesPanelChangeMoved(),
      tone: "warn",
      joins: m.batchesPanelJoinsApproved(),
    };
  if (!change.practice && change.practiceRefused)
    return {
      kind: "refused",
      state: m.batchesPanelChangeRefused({ reason: change.practiceRefused }),
      tone: "warn",
      joins: "",
    };
  if (!change.practice && change.practiceTrying)
    return { kind: "trying", state: m.batchesPanelChangeTrying(), tone: "busy", joins };
  if (!change.practice && change.practiceWaitsBatch && batch)
    return {
      kind: "waits-batch",
      state: batch.held
        ? m.batchesPanelChangeWaitsBatchRepair({ number: batch.number })
        : m.batchesPanelChangeWaitsBatchCombine({ number: batch.number }),
      tone: "idle",
      joins: m.batchesPanelJoinsChecked(),
    };
  const ahead = change.practiceAheadKey;
  switch (change.practice) {
    case "fits":
      return { kind: "fits", state: m.batchesPanelChangeFits(), tone: "ok", joins };
    case "rebuilding":
      return {
        kind: "rebuilding",
        state: ahead
          ? m.batchesPanelChangeRebuildingAhead({ key: ahead })
          : m.batchesPanelChangeRebuilding(),
        tone: "busy",
        joins,
      };
    case "waiting-repair":
      return {
        kind: "waiting-repair",
        state: ahead
          ? m.batchesPanelChangeWaitsRepairAhead({ key: ahead })
          : m.batchesPanelChangeWaitsRepair(),
        tone: "idle",
        joins,
      };
    default:
      return { kind: "unchecked", state: m.batchesPanelChangeUnchecked(), tone: "ring", joins };
  }
}

type LeftOut = PanelBatchRepo["leftOut"][number];

/**
 * What happens next to a change left out of its batch, and who has it. A
 * copy of `leftOutNext` in src/shared/batches.ts, since a panel imports only
 * its own files; a test holds the two equal.
 */
export type LeftOutNext =
  | "merge"
  | "answer"
  | "rejoins"
  | "rebuilding"
  | "review"
  | "checks"
  | "after"
  | "alone"
  | "idle"
  | "none";

/** The facts `leftOutNext` reads, as `LeftOutFacts` names them. */
export type LeftOutFacts = {
  rejoins: boolean;
  review: boolean;
  ahead: boolean;
  alone: boolean;
  task: {
    status: string;
    activity: string | null;
    waitingCardId: string | null;
    waitingCardMerges?: boolean;
    checks?: boolean;
  } | null;
};

export function leftOutNext(facts: LeftOutFacts): LeftOutNext {
  const { task } = facts;
  if (task?.waitingCardId) return task.waitingCardMerges ? "merge" : "answer";
  if (facts.rejoins) return "rejoins";
  if (task?.status === "active" && (task.activity === "running" || task.activity === "starting"))
    return "rebuilding";
  if (facts.review) return "review";
  if (task?.status === "active" && task.checks) return "checks";
  if (facts.ahead) return "after";
  if (facts.alone) return "alone";
  if (task?.status === "active" || task?.status === "open") return "idle";
  return "none";
}

/**
 * A left-out change's next step, reading its task's row from the board: its
 * status, activity, the card it waits on, and whether the app watches its
 * checks or a run for its crewmate (a `checks` or `run` wait).
 */
export function nextOf(entry: LeftOut, rows: readonly PanelTaskRow[] | null): LeftOutNext {
  const row = rows?.find((task) => task.id === entry.taskId);
  const checks = row?.waits?.some((wait) => wait.kind === "checks" || wait.kind === "run");
  return leftOutNext({
    rejoins: entry.rejoins,
    review: entry.review !== null,
    ahead: entry.aheadKey !== null,
    alone: entry.alone,
    task: row
      ? {
          status: row.status,
          activity: row.activity,
          waitingCardId: row.waitingCardId,
          ...(row.waitingCardMerges ? { waitingCardMerges: true } : {}),
          ...(checks ? { checks: true } : {}),
        }
      : null,
  });
}

/** Whether a left-out change's next step is the captain's or no one's: its label is bright. */
export function nextLit(next: LeftOutNext): boolean {
  return next === "merge" || next === "answer" || next === "none";
}

/** A left-out row's dot, by the held batch's rule: warm for you and the crew, a ring for nothing needed, red for no one. */
export function nextTone(next: LeftOutNext): "busy" | "warn" | "danger" | "ring" {
  if (next === "merge" || next === "answer") return "warn";
  if (next === "rebuilding" || next === "review" || next === "checks" || next === "idle")
    return "busy";
  if (next === "none") return "danger";
  return "ring";
}

/** A left-out row's short next step: `needs your merge`, `after INF-12`. */
export function nextShort(entry: LeftOut, next: LeftOutNext): string {
  switch (next) {
    case "merge":
      return m.batchesPanelNextMerge();
    case "answer":
      return m.batchesPanelNextAnswer();
    case "rejoins":
      return m.batchesPanelNextRejoins();
    case "rebuilding":
      return m.batchesPanelNextRebuilding();
    case "review":
      return m.batchesPanelNextReview();
    case "checks":
      return m.batchesPanelNextChecks();
    case "after":
      return m.batchesPanelNextAfter({ key: entry.aheadKey ?? "" });
    case "alone":
      return m.batchesPanelNextAlone();
    case "idle":
      return m.batchesPanelNextIdle();
    case "none":
      return m.batchesPanelNextNone();
  }
}

/** A left-out change's next step as a sentence, for the rest label and the details card. */
export function nextSentence(entry: LeftOut, next: LeftOutNext): string {
  switch (next) {
    case "merge":
      return m.batchesPanelNextMergeSentence();
    case "answer":
      return m.batchesPanelNextAnswerSentence();
    case "rejoins":
      return m.batchesPanelNextRejoinsSentence();
    case "rebuilding":
      return m.batchesPanelNextRebuildingSentence();
    case "review":
      return m.batchesPanelNextReviewSentence({ key: entry.review ? taskName(entry.review) : "" });
    case "checks":
      return m.batchesPanelNextChecksSentence();
    case "after":
      return m.batchesPanelNextAfterSentence({ key: entry.aheadKey ?? "" });
    case "alone":
      return m.batchesPanelNextAloneSentence();
    case "idle":
      return m.batchesPanelNextIdleSentence();
    case "none":
      return m.batchesPanelNextNoneSentence();
  }
}

/** Why a change was left out, in a sentence; the reason's own words stay English, as the crewmate reads them. */
export function leftOutWhy(entry: LeftOut): string {
  // A wait loop's note is already a sentence. Wrapping it would read "because Waits on".
  if (entry.reason.startsWith("Waits on "))
    return entry.reason.endsWith(".") ? entry.reason : `${entry.reason}.`;
  return m.batchesPanelLeftOutBecause({
    reason: entry.aheadKey
      ? m.batchesPanelLeftOutAhead({ reason: entry.reason, key: entry.aheadKey })
      : entry.reason,
  });
}

/** A batch control the panel offers (docs/forge.md, "Batch controls"), Try again on a hold among them. */
export type Control = "start-now" | "pause" | "resume" | "stop" | "try-again";

/**
 * The controls a project's batches take now, as the app would answer them: Start now while
 * no batch is open or starting and a change waits; Pause while changes wait and none is paused; Resume
 * while paused; Stop on a batch whose checks run or passed, never a held one or one in the
 * host's merge queue; Try again on a held batch. A project from a home before batch controls
 * takes none.
 */
export function controlsOf(repo: PanelBatchRepo): Control[] {
  if (repo.paused === undefined) return [];
  const open = repo.open;
  const controls: Control[] = [];
  if (!open && repo.line.length > 0 && repo.starting === undefined) controls.push("start-now");
  if (repo.paused === null && repo.line.length > 0) controls.push("pause");
  if (repo.paused !== null) controls.push("resume");
  if (open?.head && (stateOf(open) === "checking" || stateOf(open) === "merging"))
    controls.push("stop");
  if (open?.head && open.hold) controls.push("try-again");
  return controls;
}

/** How long new batches have been paused: `paused 12m`. */
export function pausedFor(repo: PanelBatchRepo, now: number): string {
  return m.batchesPanelPausedFor({ duration: took(now - (repo.paused ?? now)) });
}

/**
 * The batch a panel row names, handed to the details card as its data so the
 * card opens on the batch pressed (docs/forge.md, "The Batches panel"):
 * `open` for the project's open batch, whose number may not exist yet, or a
 * finished batch's number. The header button and Show your batches hand none.
 */
export type BatchFocus = { repoId: string; batch: "open" | number };

/** A card's data read as a `BatchFocus`, or null for anything else. */
export function batchFocusOf(data: unknown): BatchFocus | null {
  if (typeof data !== "object" || data === null) return null;
  const { repoId, batch } = data as Record<string, unknown>;
  if (typeof repoId !== "string") return null;
  if (batch !== "open" && typeof batch !== "number") return null;
  return { repoId, batch };
}
