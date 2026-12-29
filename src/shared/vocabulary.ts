import { formatNumber } from "./i18n/format.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";
import {
  type BareMessage,
  englishOf,
  type Said,
  type SaidPart,
  said,
  saidList,
  saidPart,
  saidWords,
} from "./i18n/said.ts";
import type { RepoDelivery } from "./repos";
import type { Rigor } from "./rigor";
import type { RunChecks, TaskDeliveryView } from "./tasks";

/**
 * The words the app says for the facts it stores (roadmap 1.5, the
 * plain-language pass; the design skill's `copy/Vocabulary.prompt.md` is
 * the one home of the rule and the table). A stored value is a posture, a
 * rigor, a checks state; what a person reads is where a change goes, how
 * carefully it was done, whether the checks passed. Shared maps keep the
 * words consistent, with compact project labels distinct from delivery prose.
 */

/**
 * A word for each state a map knows, typed by those states so a reader
 * naming one gets a string, while a stored value read as a plain string
 * still indexes it (an unknown one reads undefined).
 */
type Words<State extends string> = Readonly<Record<State, string>> &
  Readonly<Partial<Record<string, string>>>;

export const DELIVERY_WORDS: Record<string, string> = {
  "direct-pr": "pull request",
  "queue-pr": "batched pull request",
  "local-only": "merged locally",
  "in-place": "built in place",
};

/** Compact delivery labels for project badges and policy choices, not task prose. */
export const PROJECT_DELIVERY_WORDS: Words<RepoDelivery> = {
  "direct-pr": "pull requests",
  "queue-pr": "batched pull requests",
  "local-only": "local merge",
};

/** What happens before a project's finished changes go in. */
export const AUTONOMY_WORDS = {
  putsInItself: "Merges on its own",
  asksFirst: "Asks first",
} as const;

/** The switch asks before merging; checked means the person is asked first. */
export const AUTONOMY_SWITCH_NAME = "Ask before merging";

/**
 * The host's merge button on a completion card, and the way out that
 * merges, by how the change goes in: its pull request merged where the
 * project lives, its branch merged here, or its version put in line for
 * the next batch, which merges it (INF-4196). While checks have not passed
 * the button reads Merge when checks pass (captain INF-1555 F12): the click
 * keeps the captain's approval and the app merges when the checks pass.
 * Once they failed it reads Merge after fixing errors (the captain's words
 * on INF-23): the click keeps the approval for a fix, which brings a new
 * version with fresh checks. Each is worded in the process's language when
 * it is read (docs/i18n.md, "The catalog"); served text asks for the English.
 */
export const MERGE_WORDS = {
  get "merge-pr"() {
    return m.mergeButtonPullRequest();
  },
  get land() {
    return m.mergeButtonBranch();
  },
  get batch() {
    return m.mergeButtonBatch();
  },
  get whenChecksPass() {
    return m.mergeButtonWhenChecksPass();
  },
  get afterFixing() {
    return m.mergeButtonAfterFixing();
  },
  /** A review the host requires still holds the pull request; the click waits for it. */
  get onceApproved() {
    return m.mergeButtonOnceApproved();
  },
  /** The crew's draft for a project whose merges need a review: the click marks it ready for review. */
  get sendForReview() {
    return m.mergeButtonSendForReview();
  },
};

/**
 * The merge button's words for a task's change: a change that joins the
 * person's own batch is put in line for the next batch; a pull request
 * merges; anything else merges its branch.
 */
export function mergeWordsFor(
  delivery: RepoDelivery | null | undefined,
  inOwnBatch: boolean,
): string {
  if (inOwnBatch) return MERGE_WORDS.batch;
  return delivery === "direct-pr" || delivery === "queue-pr"
    ? MERGE_WORDS["merge-pr"]
    : MERGE_WORDS.land;
}

/** The button the app puts beside a merge that keeps the task, in place of Discard (INF-2744). */
export const MERGE_NOT_NOW_SAID: Said = said("mergeButtonNotNow");
export const MERGE_NOT_NOW_WORDS = englishOf(MERGE_NOT_NOW_SAID);

/**
 * The button beside Merge on a Quick or Default pull request's merge card
 * (INF-562, the captain's own words for it): the click makes the task
 * Careful, so its built work is reviewed before a new merge card comes back.
 */
export const REVIEW_CAREFULLY_SAID: Said = said("mergeButtonReviewCarefully");
export const REVIEW_CAREFULLY_WORDS = englishOf(REVIEW_CAREFULLY_SAID);

/**
 * The button beside it on failed checks (INF-1137 friction 6): the click is
 * the captain's own word that the failed checks do not hold this version,
 * so the app merges it now.
 */
export const MERGE_ANYWAY_SAID: Said = said("mergeButtonAnyway");
export const MERGE_ANYWAY_WORDS = englishOf(MERGE_ANYWAY_SAID);

/** The host's button on a card that merges past the branch rules (FI3-1571 piece 2). */
export function skipRulesMergeWords(): string {
  return m.mergeButtonSkippingRules();
}

/**
 * The host's button in its place when that merge skips no rule, only failed
 * checks: the sign-in is exempt from every rule set holding the branch, or
 * none holds it (docs/forge.md, "A merge past the branch rules").
 */
export function failedChecksMergeWords(): string {
  return m.mergeButtonFailedChecks();
}

/** The host's button on a card that asks to send a write (FI3-1571 piece 4), naming where it goes. */
export function sendWriteWords(place: string): string {
  return `Send it to ${place}`;
}

/**
 * The host's button on a /feedback report's card in place of `sendWriteWords`
 * (docs/feedback.md, "The review card"), worded in the process's language.
 */
export function submitFeedbackWords(): string {
  return m.feedbackSubmitButton();
}

/** The host's button on a share's card (docs/listing-share.md, "The card"). */
export function shareWords(change: "list" | "withdraw"): string {
  return change === "withdraw" ? m.listingTakeBackButton() : m.listingPublishButton();
}

export const RIGOR_WORDS: Words<Rigor> = {
  quick: "Quick",
  standard: "Default",
  reviewed: "Careful",
};

/**
 * Each rigor's name as a person reads it, in the process's language. `RIGOR_WORDS` keeps the English a model reads
 * (docs/i18n.md, "What stays English").
 */
export const RIGOR_LABELS: Readonly<Record<Rigor, string>> = {
  get quick() {
    return m.feedCareQuick();
  },
  get standard() {
    return m.feedCareStandard();
  },
  get reviewed() {
    return m.feedCareReviewed();
  },
};

/** The project a fact names for a task that sits in no project. */
export const DEFAULT_WORKSPACE_WORD = "Default workspace";

export const CHECK_WORDS: Words<NonNullable<TaskDeliveryView["ci"]>> = {
  green: "passed",
  red: "failed",
  pending: "running",
  "no-pr": "no pull request yet",
  merged: "merged outside the app",
};

/**
 * `CHECK_WORDS` as facts a person's window words in its own language, for
 * checks known by their one state, as a merge card saved them before readings
 * kept each check. The English constants stay as the crew reads them.
 */
export const CHECK_SAID: Readonly<Record<NonNullable<TaskDeliveryView["ci"]>, SaidPart>> = {
  green: saidPart("taskChecksPassed"),
  red: saidPart("taskChecksFailed"),
  pending: saidPart("taskChecksRunning"),
  "no-pr": saidPart("taskChecksNoPullRequest"),
  merged: saidPart("taskChecksMergedOutside"),
};

/** What the checks say of a run started by hand, by its state (INF-594). */
export const RUN_CHECK_WORDS: Words<RunChecks["state"]> = {
  running: CHECK_WORDS.pending,
  passed: CHECK_WORDS.green,
  failed: CHECK_WORDS.red,
  cancelled: "cancelled",
};

/** `RUN_CHECK_WORDS` as facts a person's window words in its own language. */
export const RUN_CHECK_SAID: Readonly<Record<RunChecks["state"], SaidPart>> = {
  running: CHECK_SAID.pending,
  passed: CHECK_SAID.green,
  failed: CHECK_SAID.red,
  cancelled: saidPart("taskChecksCancelled"),
};

/**
 * A requested run the app watches, in its own cell on the merge card's
 * strip beside the pull request's own checks: queued while every unfinished
 * job waits for a machine, running once a machine has taken one.
 */
export const RUN_WATCH_WORDS = {
  queued: "queued",
  running: CHECK_WORDS.pending,
} as const;

export const CHECKS_NOT_READ_WORDS = "not read yet";
export const CHECKS_NOT_READ_SAID: SaidPart = saidPart("settleChecksNotRead");

/** `RUN_WATCH_WORDS` with how long the run has waited or run, as a fact. */
export const RUN_WATCH_SAID = {
  queued: "settleQueuedFor",
  running: "settleRunningFor",
} as const;

/**
 * The merge card's Batch check cell (INF-3208): a change's place in its
 * batch, apart from the change's own checks. The batch's own words fill it
 * beside the state word.
 */
export const BATCH_CHECK_WORDS = {
  label: "Batch check",
  states: {
    waiting: "waiting",
    "in-batch": "in a batch run",
    paused: "paused",
    passed: "passed",
    failed: "failed",
  },
  /** The link to the batch's pull request, after its words under the status line. */
  run: "Open the run",
  /**
   * How many times the change was sent back from its batch (INF-5097): the
   * state's value on a version not in line yet, and the summary of the list
   * of reasons under the status line.
   */
  sentBack: (count: number) =>
    `sent back ${count === 1 ? "once" : count === 2 ? "twice" : `${count} times`}`,
  sentBackSummary: (count: number) =>
    `Sent back from its batch ${count === 1 ? "once" : count === 2 ? "twice" : `${count} times`}`,
  /** The batch checks that never ran on a sent-back version, after its reason. */
  neverRan: (checks: readonly string[]) => `Never ran there: ${checks.join(", ")}.`,
  /** A send-back whose hold kept no list of checks that never ran, whatever the reason. */
  neverRanUnknown: "Which checks never ran there is not known.",
} as const;

/**
 * `BATCH_CHECK_WORDS` as facts each window words in its own language. The
 * English constants stay as the crew reads them.
 */
export const BATCH_CHECK_SAID = {
  label: said("settleBatchLabel"),
  states: {
    waiting: saidPart("settleBatchWaiting"),
    "in-batch": saidPart("settleBatchInBatch"),
    paused: saidPart("settleBatchPaused"),
    passed: saidPart("settleBatchPassed"),
    failed: saidPart("settleBatchFailed"),
  },
  run: said("settleBatchOpenRun"),
  sentBack: (count: number): SaidPart =>
    count === 1
      ? saidPart("settleBatchSentBackOnce")
      : count === 2
        ? saidPart("settleBatchSentBackTwice")
        : saidPart("settleBatchSentBackTimes", { count }),
  sentBackSummary: (count: number): SaidPart =>
    count === 1
      ? saidPart("settleBatchSentBackSummaryOnce")
      : count === 2
        ? saidPart("settleBatchSentBackSummaryTwice")
        : saidPart("settleBatchSentBackSummaryTimes", { count }),
  neverRan: (checks: readonly string[]): SaidPart =>
    saidPart("settleBatchNeverRan", { checks: checks.join(", ") }),
  neverRanCount: (count: number): SaidPart => saidPart("settleBatchNeverRanCount", { count }),
  neverRanUnknown: saidPart("settleBatchNeverRanUnknown"),
} as const;

/**
 * The task record's Pull requests row (INF-2490): one line per pull request
 * on a task with more than one, its state and the one whose merge closes it.
 */
export const PULL_REQUEST_WORDS = {
  get label() {
    return m.uiTaskFactsPullRequests();
  },
  get merged() {
    return m.uiTaskFactsPullMerged();
  },
  /** An unmerged pull request's own checks, whole, since languages order and inflect the two words differently. */
  checks: {
    get green() {
      return m.uiTaskFactsPullChecksPassed();
    },
    get red() {
      return m.uiTaskFactsPullChecksFailed();
    },
    get pending() {
      return m.uiTaskFactsPullChecksRunning();
    },
    get merged() {
      return m.uiTaskFactsPullChecksMergedOutside();
    },
    get unread() {
      return m.uiTaskFactsPullChecksUnread();
    },
  },
  get closes() {
    return m.uiTaskFactsPullCloses();
  },
};

/**
 * What a change adds and deletes, as the fact strip's Lines cell says it
 * (INF-820): the plus and the minus sign beside separate words, so neither
 * count reads as the other.
 */
export function changeLinesWords(added: number, deleted: number): string {
  return `+${formatNumber(added)} added · −${formatNumber(deleted)} deleted`;
}

/** The same counts and words as a fact each window words in its own language. */
export function changeLinesSaid(added: number, deleted: number): SaidPart {
  return saidPart("settleLinesRest", {
    added: formatNumber(added),
    deleted: formatNumber(deleted),
  });
}

/**
 * The same counts as a merge card's reference says them in the open
 * (INF-3709's plan): `+316 −13`, the signs alone; the words above ride on
 * rest.
 */
export function changeLinesShortWords(added: number, deleted: number): string {
  return `+${formatNumber(added)} −${formatNumber(deleted)}`;
}

/**
 * A change's lines at a review round as the words served to the crew say
 * them (docs/delivery-rigor.md, "A review handoff on the record"): the
 * written lines first, the generated ones named apart so neither hides
 * the other.
 */
export function roundLinesWords(lines: {
  added: number;
  deleted: number;
  generated?: { added: number; deleted: number };
}): string {
  // i18n-exempt: served to the crew, stays English
  const written = `${changeLinesShortWords(lines.added, lines.deleted)} lines`;
  return lines.generated
    ? // i18n-exempt: served to the crew, stays English
      `${written}, and ${changeLinesShortWords(lines.generated.added, lines.generated.deleted)} in generated files`
    : written;
}

const RIGOR_SAID: Readonly<Record<Rigor, SaidPart>> = {
  quick: saidPart("feedCareQuick"),
  standard: saidPart("feedCareStandard"),
  reviewed: saidPart("feedCareReviewed"),
};

/**
 * The rigor level in a merge card's reference, shown only when the level is
 * not Default (INF-3709's plan, the captain's answer 3; renamed from care in
 * INF-3959): `Careful rigor`, one message, since a language may put the
 * level's name after the word for rigor.
 */
export function rigorReferenceSaid(rigor: Rigor): Said {
  return said("settleCare", { care: RIGOR_SAID[rigor] });
}

/** An independent review's verdict, as a fact strip says it. */
export const REVIEW_WORDS: Words<"pass" | "findings" | "blocked"> = {
  pass: "passed",
  findings: "findings",
  blocked: "blocked",
};

/**
 * A passed review that does not cover the version on offer (INF-3141): it
 * read an earlier version, so a screen never shows it as a plain pass.
 */
export const REVIEW_EARLIER_WORDS = "passed at an earlier version";

/**
 * A merge card's Review state as facts each window words in its own
 * language; `REVIEW_WORDS` and `REVIEW_EARLIER_WORDS` stay as the crew
 * reads them.
 */
export const REVIEW_SAID = {
  label: said("settleReviewLabel"),
  verdicts: {
    pass: saidPart("settleReviewPassed"),
    findings: saidPart("settleReviewFindings"),
    blocked: saidPart("settleReviewBlocked"),
  },
  earlier: saidPart("settleReviewEarlier"),
  open: saidPart("settleReviewOpen"),
} as const;

/**
 * A pass a takeover carries from the task whose review earned it, at the
 * very same version (INF-6536 finding 3): the fact names that task.
 */
export function reviewCarriedWords(key: string): string {
  return m.recordReviewPassedIn({ key });
}

/**
 * A pass that read another version whose files are the same as the one on
 * offer (INF-7520): why it covers that version, beside the verdict.
 */
export function reviewSameFilesWords(head?: string): string {
  return head
    ? m.recordReviewSameFilesCovers({ head: head.slice(0, 7) })
    : m.recordReviewSameFilesHere();
}

/**
 * What a plugin can read, in the person's words (the consent card, one
 * plugin vehicle Phase A; the design skill's vocabulary table): the app's
 * own reads a panel may declare, by catalog name. Each names its message, so
 * a saved card's line is worded in the language of whoever shows it.
 */
const READ_MESSAGES: Readonly<Record<string, BareMessage>> = {
  "quota.snapshot": "panelReadsAllowance",
  "tasks.board": "panelReadsTasks",
  "tasks.detail": "panelReadsTaskDetail",
  "tasks.search": "panelReadsClosedTasks",
  "tasks.asks": "panelReadsTaskAsks",
  "feed.recent": "panelReadsActivity",
  "forge.changes": "panelReadsPullRequests",
  "automation.list": "panelReadsAutomations",
  "automation.kept": "panelReadsKeptJobs",
  "batches.list": "batchesReadWords",
  "knowledge.collections": "panelReadsKnowledgeCollections",
  "knowledge.graph": "panelReadsKnowledgeGraph",
  "knowledge.concepts": "panelReadsKnowledgeIdeas",
  "knowledge.findings": "panelReadsKnowledgeFindings",
  "knowledge.entry": "panelReadsKnowledgeEntries",
  "knowledge.directions": "panelReadsDirections",
  "knowledge.direction": "panelReadsDirectionHistory",
  "settings.current": "panelReadsSettings",
};

/**
 * The views of the app's record a plugin may query, by the name before the
 * version (`v_usage` for `v_usage_v1`), so a later `_v2` still reads.
 */
const VIEW_MESSAGES: Readonly<Record<string, BareMessage>> = {
  v_version: "panelViewDataVersion",
  v_tasks: "panelReadsTasks",
  v_task_events: "panelViewTaskEvents",
  v_usage: "panelViewUsage",
  v_feed: "panelReadsActivity",
  v_quota_windows: "panelReadsAllowance",
  v_routing: "panelViewRouting",
  v_projects: "panelViewProjects",
  v_repos: "panelViewProjectSetups",
  v_cards: "panelViewCards",
  v_card_answers: "panelViewCardAnswers",
  v_card_threads: "panelViewCardThreads",
  v_captain_messages: "panelViewCaptainMessages",
};

/**
 * What a panel reads as one list, worded where it is shown (`saidList`); undefined
 * when it reads nothing. A name with no words of its own here is said as it is.
 */
export function readsSaid(
  reads: readonly string[],
  views: readonly string[],
): SaidPart | undefined {
  const messages = new Set([
    ...reads.map((name) => READ_MESSAGES[name] ?? saidWords({ [SOURCE_LANGUAGE]: name })),
    ...views.map(
      (view) =>
        VIEW_MESSAGES[view.replace(/_v[0-9]+$/, "")] ?? saidWords({ [SOURCE_LANGUAGE]: view }),
    ),
  ]);
  const [first, ...rest] = messages;
  return first && saidList([first, ...rest]);
}
