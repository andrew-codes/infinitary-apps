import type { ChangeRequestKind } from "./forgeKinds";
import { inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";

/**
 * A reviewed pull request a `request_merge` card asks the captain to
 * authorize (FI3-1543). The host stores it; the agent never supplies the
 * target on the click. Preparing one grants no approval and merges nothing.
 */

export const MERGE_REVIEW_METHODS = ["squash"] as const;
export type MergeReviewMethod = (typeof MERGE_REVIEW_METHODS)[number];

/**
 * The crew's declaration that this exact head intentionally has no checks.
 * The host checks the head and the fresh check facts; it does not judge the
 * evidence by reading it.
 */
export type AbsentChecksDeclaration = {
  headSha: string;
  /** Workflow and changed-file evidence the crew judged applicable. */
  evidence: string;
  /** The local gate the crew ran at this head, and its result. */
  localGate: string;
};

/**
 * One branch rule a merge past the rules may skip (FI3-1571 piece 2): the
 * rule in plain English words, which served text and the fresh read before
 * the send compare, and the rule set that holds it, as GitHub names it.
 * `type` is GitHub's own rule type, which the card words in the reader's
 * language (`skippedRuleWords`); a review saved before it has none.
 */
export type SkippedRule = { ruleset: string; rule: string; type?: string };

/** What a merge past the branch rules skips, as its review read it. */
export type MergeSkips = {
  /** Rules this sign-in skips: only those of rule sets GitHub applies to it. */
  rules: SkippedRule[];
  /** Checks that failed at the reviewed version, by name. */
  failedChecks: string[];
  /**
   * Rule sets holding the branch that this sign-in is exempt from, by name:
   * GitHub applies none of their rules to it, so the merge skips none of
   * them and GitHub records no bypass. Absent on reviews read before
   * exemptions were told apart, which list those rules among `rules`.
   */
  exempt?: string[];
};

/**
 * Who opened a pull request, as its host names the account: the host's
 * permanent id for it, in the same form a sign-in keeps its account's number
 * (`HeldAccount.user`: GitHub's and GitLab's user id, Bitbucket Cloud's
 * uuid, Bitbucket Data Center's user name), and the handle it shows. Only the
 * id decides whose it is (`pullIsTheirs`); the handle is for display.
 */
export type PullAuthor = { id: string; handle: string };

/** A host's author fields as a `PullAuthor`, or none unless both are named. */
export function pullAuthor(id: unknown, handle: unknown): PullAuthor | undefined {
  const named =
    typeof id === "number" && Number.isSafeInteger(id)
      ? String(id)
      : typeof id === "string"
        ? id
        : "";
  return named && typeof handle === "string" && handle ? { id: named, handle } : undefined;
}

/** A pull reading's `author` field, present only when the host named one. */
export function withAuthor(author: PullAuthor | undefined): { author?: PullAuthor } {
  return author ? { author } : {};
}

/**
 * An Infinitary Careful record read from a pull request's description on
 * github.com (`readPipelineAttestation`): the version its author's review
 * and live proof covered, and the live validation counts it states. The
 * author's own words, which the app cannot confirm: it only shows on the
 * card (docs/delivery-rigor.md, "Someone else's pull request") and never
 * counts as a review, a care, a hold's pass or a merge decision's input.
 */
export type AuthorCarefulRecord = {
  head: string;
  liveValidation?: { verdict: string; live: number; total: number };
};

/**
 * Any open pull request in the task's project, whoever opened it: naming it
 * makes it one of the task's changes (INF-2490, `primitives/changes.md`).
 * A review saved before then also names whose it was; nothing reads that.
 */
export type MergeReview = {
  id: string;
  /**
   * The managed project the pull request is in when it is not the task's
   * own (INF-2510): open_change opened it there. Absent means the task's
   * own project.
   */
  repoId?: string;
  /** `github` includes GitHub Enterprise. */
  kind: ChangeRequestKind;
  host: string;
  owner: string;
  name: string;
  number: number;
  headSha: string;
  /** Source identity read with this review; absent on older same-project reviews. */
  headRepo?: string;
  headRepoId?: number;
  base: string;
  branch: string;
  /** Who opened it, where its host said; absent on reviews read before authors were kept. */
  author?: PullAuthor;
  /**
   * The Infinitary Careful record its description carried when it was read
   * at `headSha`, on github.com only; absent when it carried none.
   */
  authorRecord?: AuthorCarefulRecord;
  /**
   * The author's own Infinitary story its description held when it was read,
   * on someone else's pull request only (docs/forge.md, "Someone else's own
   * story"): the kept file that holds it (`TheirStories`) and the version it
   * is about. For the card alone; no model is told its words.
   */
  authorStory?: { file: string; head: string };
  method: MergeReviewMethod;
  title: string;
  absentChecks?: AbsentChecksDeclaration;
  /**
   * The task's own `open_change` opened this pull request, or answered the
   * one already open for the branch it named, for the task to deliver it
   * (`ChangePublication.selectOpened`). A pull request the task only reviewed
   * or checked has none, so it never holds the task's close as done
   * (`openedByTask`). A later review of the same pull request keeps it
   * (`ChangeContext.select`). A review saved before it has none.
   */
  opened?: true;
  /**
   * The review read that the captain's click puts this outside pull request
   * in line for the project's next batch instead of merging it alone
   * (docs/forge.md, "An outside pull request in a batch"): a pull request from
   * another repository onto the default branch of a batched GitHub project
   * whose rules allow a merge commit.
   */
  batch?: true;
  /**
   * The approving review the click sends on the pull request at the approved
   * version, marked before it goes out so it is never sent twice: `outcome`
   * once known, `unknown` when the host's answer never came.
   */
  approval?: { head: string; at: number; outcome?: "sent" | "failed" | "unknown" };
  /**
   * A merge past the branch rules (FI3-1571 piece 2): GitHub only, squash
   * only. The card names every rule it may skip and every failed check;
   * only the captain's click on that card sends it.
   */
  skips?: MergeSkips;
  /**
   * Set before a merge past the rules is sent, then its outcome, so a
   * second click, a restart or a revised card never sends it again.
   */
  sent?: { at: number; outcome?: "failed" | "unknown"; text?: string };
  at: number;
  /**
   * Set once a merge of this review is confirmed, so a repeat sends nothing;
   * `by` names the captain when their own click sent it. `approved` is
   * written on a merge the app sent, by that click or on its own: true when
   * the host put in the version sent, false when it put in a later push. A
   * merge found already merged has none, and neither has one an app older
   * than it stored, which `by` speaks for. `from` is where the branch stood
   * before a merge that landed several commits in a line, such as GitHub's
   * rebase merge or GitLab's fast-forward merge, so every commit from there
   * to `sha` is the merge's.
   */
  receipt?: {
    head: string;
    sha?: string;
    from?: string;
    at: number;
    by?: "captain";
    approved?: boolean;
  };
};

/** How many reviews a task keeps. Older ones drop; a receipt stays findable until then. */
export const MERGE_REVIEW_CAP = 8;

/**
 * A GitHub rule type in plain English words, for the rules that can hold a
 * pull request's merge; undefined for the ones that only guard creating,
 * deleting, renaming or force-pushing a branch, or creating, deleting,
 * renaming, transferring or changing the visibility of the repository,
 * which a merge never meets.
 * A type the app does not know yet reads as GitHub names it.
 */
export function mergeRuleWords(type: string): string | undefined {
  if (NOT_MERGE_RULES.has(type)) return undefined;
  const words = MERGE_RULE_WORDS.get(type);
  return words ? inLanguage(SOURCE_LANGUAGE, words) : type.replace(/_/g, " ");
}

/**
 * A skipped rule in the reader's language, from its saved GitHub type; a
 * type the catalog has no words for, or a review saved before types were,
 * shows its saved words.
 */
export function skippedRuleWords(rule: SkippedRule): string {
  const words = rule.type === undefined ? undefined : MERGE_RULE_WORDS.get(rule.type);
  return words ? words() : rule.rule;
}

const NOT_MERGE_RULES = new Set([
  "creation",
  "deletion",
  "repository_create",
  "repository_delete",
  "repository_name",
  "repository_transfer",
  "repository_visibility",
  "non_fast_forward",
  "branch_name_pattern",
  "tag_name_pattern",
]);

const MERGE_RULE_WORDS = new Map<string, () => string>([
  ["pull_request", m.mergeRuleReview],
  ["required_status_checks", m.mergeRuleStatusChecks],
  ["required_deployments", m.mergeRuleDeployments],
  ["required_signatures", m.mergeRuleSignatures],
  ["required_linear_history", m.mergeRuleLinearHistory],
  ["merge_queue", m.mergeRuleMergeQueue],
  ["update", m.mergeRuleUpdate],
  ["code_scanning", m.mergeRuleCodeScanning],
  ["code_quality", m.mergeRuleCodeQuality],
  ["copilot_code_review", m.mergeRuleCodeReview],
  ["workflows", m.mergeRuleWorkflows],
  ["commit_message_pattern", m.mergeRuleCommitMessage],
  ["commit_author_email_pattern", m.mergeRuleCommitEmail],
  ["committer_email_pattern", m.mergeRuleCommitEmail],
  ["file_path_restriction", m.mergeRuleFiles],
  ["max_file_path_length", m.mergeRuleFiles],
  ["file_extension_restriction", m.mergeRuleFiles],
  ["max_file_size", m.mergeRuleFiles],
]);

/** A contributor source is a host fact, never inferred from its branch name. */
export function isForkReview(review: MergeReview): boolean {
  return (
    !!review.headRepo &&
    review.headRepo.toLowerCase() !== `${review.owner}/${review.name}`.toLowerCase()
  );
}
