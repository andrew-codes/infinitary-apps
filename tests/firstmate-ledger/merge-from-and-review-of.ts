import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The trim after merge_from moved spawn_crewmate's into and review_of rules into the
  // delivery guide, and dropped skipped_plan_because's copy of the sequences guide's tests.
  {
    rule: "a branch the captain names is one where the project lives, never a batch's or the task's own",
    home: { guide: "delivery" },
    says: "it must be a branch where the project lives, never infinitary-batch/ or the task's own branch, and never on the personal workspace.",
  },
  {
    rule: "a change going into another branch opens its own pull request and merges alone",
    home: { guide: "delivery" },
    says: "A change going into a branch other than the project's own opens its own pull request and merges alone at the captain's click, even on a batched project.",
  },
  {
    rule: "a branch named for all of a project's work is its working branch",
    home: { guide: "delivery" },
    says: "When the captain names a branch for all of a project's work, offer the project's workingBranch instead.",
  },
  {
    rule: "a review runs in its builder's project and on its builder's computer",
    home: { guide: "delivery" },
    says: "review_of: pass the user's original words and same repo_id. It runs on its builder's computer: omit runs_on_ask.",
  },
  {
    rule: "the plan is skipped only for one nameable place, no changed rule and a result checkable by looking",
    home: "sequences",
    says: "Skip the plan only when you can name one place the change touches, no rule, state transition, or meaning changes, and the result is checkable by looking.",
  },
] satisfies LedgerEntry[];
