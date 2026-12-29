import type { BatchHold } from "@shared/batches";
import { namedCheck, redChecks } from "@shared/checkNames";
import { HOME } from "@shared/deviceNames";
import { formatList } from "@shared/i18n/format";
import { type Said, said, saidPartSchema } from "@shared/i18n/said";
import type { TrialBlock } from "./trial";

/** What a line says of the checks that did not pass, as a hold keeps them. */
type ChecksHeld = Pick<BatchHold, "checks" | "notRun" | "firstFailed">;

/** How many checks did not pass, however they ended: what a line says that can name none. */
const all = (held: ChecksHeld) => new Set(held.checks).size;

/** The words a batch puts on the Activity feed and its tasks, from one owner. */
export const BATCH_WORDS = {
  formed: (project: string, label: string, count: number): Said =>
    count === 1
      ? said("feedBatchFormedOne", { project, label })
      : said("feedBatchFormedMany", { project, label, count }),
  merged: (project: string, label: string, count: number): Said =>
    count === 1
      ? said("feedBatchMergedOne", { project, label })
      : said("feedBatchMergedMany", { project, label, count }),
  held: (project: string, label: string, held: ChecksHeld | undefined): Said => {
    if (!held?.checks.length) return said("feedBatchHeldUnnamed", { project, label });
    const named = namedCheck(redChecks(held.checks, held.notRun, held.firstFailed));
    if ("count" in named)
      return said("feedBatchHeldNotPassed", { project, label, count: all(held) });
    return named.more > 0
      ? said("feedBatchHeldFirst", { project, label, check: named.check, count: named.more })
      : said("feedBatchHeldChecks", { project, label, checks: named.check });
  },
  noWay: (project: string, label: string): Said => said("feedBatchHeldNoWay", { project, label }),
  /** Ready to merge, it waits for a member's crewmate to answer the captain's newer words. */
  waitsForWords: (project: string, label: string, task: string): Said =>
    said("feedBatchWaitsForWords", { project, label, task }),
  /** That member's crewmate did not answer in time: it left, and the rest combine again. */
  leftForWords: (project: string, label: string, task: string): Said =>
    said("feedBatchLeftForWords", { project, label, task }),
  /** The host's own words on a refused merge, kept as it gave them. */
  refused: (project: string, label: string, detail: string): Said =>
    said("feedBatchHeldRefused", { project, label, detail }),
  /** A merge the host never answered, whose pull request is still open: held, never called refused. */
  unanswered: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchHeldUnanswered", { project, label, place })
      : said("feedBatchHeldUnansweredHost", { project, label }),
  /** The host's merge queue removed the batch without merging it. */
  removedHeld: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchHeldRemoved", { project, label, place })
      : said("feedBatchHeldRemovedHost", { project, label }),
  queued: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchQueued", { project, label, place })
      : said("feedBatchQueuedHost", { project, label }),
  /** A merge the host took and still reads as running: said once, and never sent again. */
  mergeRunning: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchMergeRunning", { project, label, place })
      : said("feedBatchMergeRunningHost", { project, label }),
  /**
   * Try again on a wait whose pull request the host did not close: its merge
   * may still finish, so nothing new was sent and the wait stays.
   */
  stillOpen: (label: string, place: string | null | undefined): Said =>
    place
      ? said("settingsProjectsBatchWaitingStillOpen", { label, place })
      : said("settingsProjectsBatchWaitingStillOpenHost", { label }),
  /** A hold detail's name for a host that names no place of its own. */
  host: "The project's host",
  /** The hold's saved detail, which the batch's status reads in English. */
  removed: (place: string) =>
    `${place} removed the pull request from its merge queue without merging it; its page there says why.`,
  /** The hold's saved detail for a merge the host took and then did not make. */
  // i18n-exempt: a hold's saved detail is English text shown beside the host's own refusals (docs/i18n.md, "Saved facts")
  notMerged: (place: string) =>
    `${place} took the merge and did not make it; its page there says why. Nothing was sent again: Try again sends a new merge.`,
  /** The hold's saved detail for a merge whose answer never came and that has not happened. */
  // i18n-exempt: a hold's saved detail is English text shown beside the host's own refusals (docs/i18n.md, "Saved facts")
  unconfirmed: (place: string) =>
    `${place} did not confirm the merge and the pull request is still open there. Nothing was sent again: Try again sends a new merge.`,
  blocked: (project: string, label: string, place: string | null | undefined): Said =>
    place
      ? said("feedBatchBlocked", { project, label, place })
      : said("feedBatchBlockedHost", { project, label }),
  /** The repair a held batch waited for, after it sent changes back beside its fix, closed first. */
  fixClosed: (project: string, label: string): Said =>
    said("feedBatchFixClosed", { project, label }),
  retried: (project: string, label: string): Said => said("feedBatchRetried", { project, label }),
  /**
   * Try again pushed nothing because a held member's approval ended (`docs/forge.md`, "A held
   * batch"): the members by key, the held version, and the answers that let it go on.
   */
  retryApprovalEnded: (label: string, members: readonly string[], head: string): Said =>
    said("batchesRetryApprovalEnded", {
      label,
      keys: formatList(members),
      head: head.slice(0, 7),
    }),
  /** The host refused to cancel a stopped batch's runs; the stop stands. */
  checksNotCancelled: (project: string, label: string, detail: string): Said =>
    said("feedBatchChecksNotCancelled", { project, label, detail }),
  /** A held batch runs its checks early with its declared fix, before the fix is approved. */
  trial: (project: string, label: string): Said => said("feedBatchTrial", { project, label }),
  /** That early run failed: the hold stays, and the fix's crewmate hears it. */
  trialFailed: (project: string, label: string, held: ChecksHeld): Said => {
    if (!held.checks.length) return said("feedBatchTrialFailedUnnamed", { project, label });
    const named = namedCheck(redChecks(held.checks, held.notRun, held.firstFailed));
    if ("count" in named)
      return said("feedBatchTrialFailedNotPassed", { project, label, count: all(held) });
    return named.more > 0
      ? said("feedBatchTrialFailedFirst", { project, label, check: named.check, count: named.more })
      : said("feedBatchTrialFailed", { project, label, checks: named.check });
  },
  /** The fix's own task line as its batch's checks start with it. */
  trialTask: (label: string): Said => said("recordNoteMergeBatchTrialTask", { label }),
  /** The fix's own task line when its confirmed story started no early run, and why. */
  trialNotStartedTask: (label: string, reason: string): Said =>
    said("recordNoteMergeBatchTrialNotStarted", { label, reason }),
  /**
   * Why a held batch's early run did not start though its combine left nothing out, in words
   * the fix's crewmate reads beside the combine's own reasons (`startTrial`).
   */
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialOffHeld: (held: string) =>
    `the fix does not build on ${held}, the version the batch holds, so an early run cannot carry it as its own difference from that version; build the fix on ${held} and confirm its story again for the batch's checks to run with it before approval`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialEarlierHeld: (base: string, held: string) =>
    `the fix builds on ${base}, an earlier version of the held batch, and an early run carries only a fix built on ${held}, the version the batch holds now`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialWaiting: (titles: readonly string[]) =>
    `${titles.map((title) => `"${title}"`).join(", ")} would wait for the change ${titles.length === 1 ? "it was" : "each was"} built on, which is neither merged nor ahead of it in the batch, so the run would not carry every held change with the fix`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialReplaces: (held: string, joined: string) =>
    `${held}, the version the batch holds, already carries this change at ${joined}, and an early run only adds a fix to what the batch holds; once this version is approved it takes that one's place and the batch's checks run with it`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialNotCarried: (held: string) => `it could not be carried with the held batch at ${held}`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialFailedToStart: (failure: string) => `the app could not combine or push it: ${failure}`,
  // i18n-exempt: a reason served to the crewmate beside the combine's English left-out reasons
  trialStackMoved:
    "a held change built on another held change could not be read at its approved version where the project lives",
  /** Why a fix's confirmed version starts no early run now (`trialStartTarget`), for its crewmate. */
  // i18n-exempt: reasons served to the crewmate in its tools' answers, never shown to a person
  trialBlocked: {
    "not-held":
      "no batch is held at its version now. While this change stays the declared fix, the run starts by itself if the batch holds for failed checks again and this version builds on the version it holds then",
    "other-hold":
      "the batch is held for something other than failed checks, such as a rule of the default branch",
    passed:
      "a rerun of the held version is declared passed, so the batch merges that version once every other check passes",
    merging: "the batch's merge at its held version was already sent",
    refused:
      "a held change lost its approval or could not be carried, and the batch runs nothing until that is answered",
    undeclared:
      "this change is not declared the held batch's fix. Once its task declares it (batch.fix), the batch runs its checks with this version, with no second confirmation",
    "awaits-another":
      "the batch waits for another declared fix, the one named when changes were sent back from it",
    "another-approved":
      "another declared fix is approved and goes in with the held changes first, so a run with this version alone would not be the batch's. Once approved, this version joins the batch if it is still held then, and the next batch otherwise",
    carried:
      "this is a version the batch already carries or sent back, not a fix built on its held version. Commit the fix, push it and confirm its story at that version",
    "in-line":
      "this version is approved and waits in line, so it joins the held changes without an early run",
  } satisfies Record<Exclude<TrialBlock, "stands">, string>,
  noStory: (project: string, label: string, titles: readonly string[]): Said =>
    said("feedBatchNoStory", {
      project,
      label,
      titles: formatList(titles.map((title) => `"${title}"`)),
    }),
  /** A story longer than the host keeps in one description or comment: the batch cannot carry it at that version. */
  storyTooLong: (project: string, label: string, titles: readonly string[]): Said =>
    said("feedBatchStoryTooLong", {
      project,
      label,
      titles: formatList(titles.map((title) => `"${title}"`)),
    }),
  /** A merged change's landed commit lost people its batch's commit credited. */
  creditMissing: (project: string, title: string, people: readonly string[]): Said =>
    said("feedBatchCreditMissing", { project, title, people: formatList(people) }),
  sentBack: (project: string, title: string, reason: string): Said =>
    said("feedBatchSentBack", { project, title, reason }),
  leftOut: (reason: string): Said => said("recordNoteMergeBatchLeftOut", { reason }),
  /** Left out for a clash with a change ahead only: the branch work goes into does not hold that change yet. */
  leftOutAhead: (reason: string): Said => said("recordNoteMergeBatchLeftOutAhead", { reason }),
  /**
   * Its crewmate was told to rebuild the change on the open batch's version
   * (docs/forge.md, "A change rebuilt on an open batch"), as a line on its task.
   */
  rebuild: (reason: string, head: string): Said =>
    said("recordNoteMergeBatchRebuild", { reason, head }),
  /**
   * Its crewmate was told, while the change waited in line, to rebuild it on
   * a practice version of the next batch (docs/forge.md, "A change rebuilt while it waits").
   */
  rebuildWaiting: (reason: string, head: string): Said =>
    said("recordNoteMergeBatchRebuildWaiting", { reason, head }),
  /** Its crewmate was told, while the change waited in line, to bring it up to date with the branch work goes into. */
  rebuildMain: (reason: string, head: string): Said =>
    said("recordNoteMergeBatchRebuildMain", { reason, head }),
  /** Its crewmate was told to rebuild it, on any of those versions, while its own checks still ran, before it was in line. */
  rebuildEarly: (reason: string, head: string): Said =>
    said("recordNoteMergeBatchRebuildEarly", { reason, head }),
  /** The change ahead that a left-out change clashed with merged with its batch. */
  clashMerged: said("recordNoteMergeBatchClashMerged"),
  /** The change ahead that a left-out change clashed with left its batch. */
  clashLeft: said("recordNoteMergeBatchClashLeft"),
  /** A new batch formed without a change in line that waits behind a task out of the line. */
  formedWithout: (note: string): Said => said("recordNoteMergeBatchFormedWithout", { note }),
  sentBackTask: (reason: string): Said => said("recordNoteMergeBatchSentBackTask", { reason }),
  superseded: (label: string, link: string | null) =>
    `This change merged as part of ${label}${link ? ` (${link})` : ""}, so this pull request is closed.`,
  ended:
    "That batch is no longer held or waiting at that version, so nothing was done; Settings shows it as it is now.",
  /** The captain's batch controls' refusals (docs/forge.md, "Batch controls"), shown where they asked. */
  controlNotBatched: (project: string): Said => said("batchesControlNotBatched", { project }),
  startOpen: (project: string, label: string, paused?: boolean): Said =>
    said(paused ? "batchesControlStartOpenPaused" : "batchesControlStartOpen", { project, label }),
  startEmpty: (project: string): Said => said("batchesControlStartEmpty", { project }),
  /** Why a saved Start now started no batch, on the panel and the feed: the host never answered in time. */
  startCut: said("batchesControlStartCut"),
  /** The combine left every change in line out, each told on its own task. */
  startNone: said("batchesControlStartNone"),
  startFailed: (project: string, reason: Said | string): Said =>
    said("feedBatchStartFailed", {
      project,
      reason: typeof reason === "string" ? reason : saidPartSchema.parse(reason),
    }),
  stopEnded: said("batchesControlStopEnded"),
  stopHeld: (label: string): Said => said("batchesControlStopHeld", { label }),
  stopQueued: (label: string): Said => said("batchesControlStopQueued", { label }),
  stopUnconfirmed: (label: string): Said => said("batchesControlStopUnconfirmed", { label }),
  stopOpening: said("batchesControlStopOpening"),
  stopStillOpen: (label: string): Said => said("batchesControlStopStillOpen", { label }),
  stopUnread: (label: string): Said => said("batchesControlStopUnread", { label }),
  // i18n-exempt: a refusal served to the first mate's tool, never shown to a person
  noRepairHeld: "No batch of this project is held, so there is no repair to record.",
  notMember: (task: string) => `${task} is not in the held batch, so nothing was sent back.`,
  namedTwice: (task: string) =>
    `${task} is named more than once, so nothing was sent back: name each change once, with one reason.`,
} as const;

/** What a crewmate's batch write waits behind for its turn at the record (`BatchTurns`). */
export type TurnBehind = {
  project: string;
  /** The turn running as the write was asked. */
  kind: "pass" | "job" | "write" | "crew";
  /** How long that turn had run, as "45s" or "9m". */
  ran: string;
  /** Writes asked earlier that still wait. */
  ahead: number;
};

function turnBehind(behind: TurnBehind): string {
  // i18n-exempt: part of a step and an answer served to the crew
  const what =
    behind.kind === "pass"
      ? `${behind.project}'s batch pass`
      : behind.kind === "job"
        ? `other work on ${behind.project}'s batches`
        : `another write to ${behind.project}'s batches`;
  // i18n-exempt: part of a step and an answer served to the crew
  const ahead =
    behind.ahead === 0
      ? ""
      : `, with ${behind.ahead} ${behind.ahead === 1 ? "write" : "writes"} ahead`;
  // i18n-exempt: part of a step and an answer served to the crew
  return `${what}, running ${behind.ran}${ahead}`;
}

/**
 * The steps and answer of a crewmate's request whose write waits its turn at a project's batch
 * record (`BatchTurns`), served to the crewmate's tool and named in its crew status and the home's
 * limit on the request (docs/helper.md, "The home's limit on a request").
 */
export const BATCH_TURN_WORDS = {
  // i18n-exempt: a step served to the crew, beside the request limit's other English steps
  waiting: (behind: TurnBehind) => `waiting for ${turnBehind(behind)}`,
  // i18n-exempt: a step served to the crew, beside the request limit's other English steps
  recording: (project: string) => `recording in ${project}'s batches`,
  // i18n-exempt: an answer served to the crewmate's tool, not shown to a person
  dropped: (behind: TurnBehind, waitedMs: number) =>
    `${HOME.The} waited ${Math.round(waitedMs / 60_000)} minutes for this write's turn at ${behind.project}'s batches, behind ${turnBehind(behind)} when it was asked, and dropped it before it ran, so nothing of it was recorded there. Send it again.`,
} as const;
