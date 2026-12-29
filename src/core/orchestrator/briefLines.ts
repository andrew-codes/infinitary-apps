import type { RepoDelivery } from "@shared/repos";
import { appTool } from "../axi/appToolWords";
import type { RetiredConstraintKind, SpawnConstraint, SpawnConstraintKind } from "./intentBrief";

// The lines both intentBrief.ts and reviewBrief.ts write: intentBrief.ts
// re-exports reviewBrief.ts, so these live apart from both and no module
// imports a value back from the one re-exporting it.

/**
 * INF-2796: work that needs the change merged first is an after-merge step
 * on its story, which the merge card draws and the merge files.
 */
export const AFTER_MERGE_DELIVERY_RULE =
  "Work needing this merged first goes in the story's afterMerge";

/**
 * What each delivery asks of finished work. In a project with batched pull
 * requests (docs/forge.md, "Batches of your own") the pushed branch is the
 * change, with no pull request of its own.
 */
export function deliveryText(delivery: RepoDelivery): string {
  switch (delivery) {
    case "direct-pr":
      return `direct-pr - finished work is pushed and opened as a pull request where the project lives (git push, then ${appTool("show_merge_card")}, or ${appTool("open_change")} where ${appTool("show_merge_card")} is not served). ${AFTER_MERGE_DELIVERY_RULE}`;
    case "queue-pr":
      return `queue-pr - finished work is pushed to its branch where the project lives and its story confirmed (git push, then ${appTool("open_change")}), with no pull request of its own. The captain's merge click puts the approved version in line: the app combines the captain's approved changes into one batch pull request, one commit for each change, and merges it once its checks pass. ${AFTER_MERGE_DELIVERY_RULE}`;
    case "local-only":
      return "local-only - work merges on a local branch and never leaves the machine";
  }
}

export const USER_WORDS_PRECEDENCE =
  "The user's words, verbatim - these outrank every elaboration below, including your own:";

/**
 * Constraint kinds the vocabulary no longer offers, with the canonical
 * sentence they carried. `plan-first` retired at contract 4.6 into a plan
 * step of its own (docs/sequences.md); a recorded spawn or a stored intent
 * that names it still reads, as a free constraint saying the same thing.
 */
// i18n-exempt: served to the crewmate in its brief, stays English
export const RETIRED_CONSTRAINT_TEXT: Record<RetiredConstraintKind, string> = {
  "plan-first":
    "plan first: present your plan as a decision card with the option you would take as its default, and wait for the choice before changing anything",
};

// i18n-exempt: served to the crewmate in its brief, stays English
export const CONSTRAINT_TEXT: Record<Exclude<SpawnConstraintKind, "free">, string> = {
  "read-only":
    "read-only: find the answer without changing anything - commit nothing, push nothing, open no pull request",
  operation: "operation: make and verify the named effect; commit nothing and open no pull request",
  "tests-required": "tests required: the work must add or extend tests for its stated intent",
  "no-new-deps": "no new dependencies",
  "minimal-diff": "minimal diff: the smallest change that meets the goal",
};

/** One constraint as a brief lists it, the same in a builder's brief and a reviewer's. */
export function constraintText(constraint: SpawnConstraint): string {
  if (constraint.kind === "free") return constraint.text ?? "";
  // A row stored before a kind retired still names it.
  const canonical =
    constraint.kind === "plan-first"
      ? RETIRED_CONSTRAINT_TEXT[constraint.kind]
      : CONSTRAINT_TEXT[constraint.kind];
  return `${canonical}${constraint.text ? ` (${constraint.text})` : ""}`;
}
