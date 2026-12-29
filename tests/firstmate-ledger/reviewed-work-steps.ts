import { DECLINED_FINDINGS, REVIEW_NEW_HEAD_NEXT } from "../../src/core/orchestrator/reportWakes";
import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // FI3-566 cut C moves the reviewed-work steps out of the core; INF-1876
  // makes the review an operation at any care, what each care asks the care
  // runbook's.
  {
    rule: "a review is commissioned when the builder's report or the captain asks for one",
    home: { guide: "delivery" },
    says: "when a builder's report or the captain asks for one, spawn_crewmate with review_of naming that task and the user's words",
  },
  {
    rule: "what each care asks is the care guidance's, never a hold of the host's",
    home: { guide: "delivery" },
    says: "what each care asks is the care guidance's, never a hold of the host's",
  },
  {
    rule: "every fix and review steer carries the captain's latest decision",
    home: { guide: "delivery" },
    says: "Carry the latest captain decision into every fix and review steer; a genuinely new, materially different problem is still reviewable.",
  },
  {
    rule: "every auto-fix finding reaches the builder verbatim, with the fixer preamble",
    home: { wake: "builder findings" },
    says: "double-check each finding is legitimate before changing code, identify all sibling sites of the broken invariant, repair the whole defect class with one small correction rather than new machinery, retrace normal callers, never resolve a finding by reverting the author's intentional change, never implement a finding the captain declined or undo a fix the captain chose merely to satisfy an earlier goal, and verify each is resolved.",
  },
  {
    rule: "info findings never block",
    home: { wake: "findings" },
    says: "Info findings never block and need no steer.",
  },
  {
    // INF-4338's direction D: the reviewer raises the card, the first mate none.
    rule: "an ask-user finding is its reviewer's to put to the captain",
    home: { wake: "findings" },
    says: "An ask-user finding is its reviewer's to put to the captain on its own Review finding card, whose answer the host sends to the builder: raise no card for it.",
  },
  {
    // INF-125 also binds a pending review to current proof/state, not just code.
    rule: "new code or proof facts are re-reviewed with the declined findings ignored",
    home: { wake: "builder report" },
    says: `${REVIEW_NEW_HEAD_NEXT.returned} ${DECLINED_FINDINGS}`,
  },
  {
    rule: "an idle reviewer is never steered for a stand-by or a status",
    home: { wake: "reviewer acknowledgment" },
    says: "an idle reviewer needs no stand-by and no status",
  },
  {
    rule: "the host owns routine re-review handoffs",
    home: { wake: "builder report" },
    says: "The host returned this report to that reviewer, which reads it next and records a verdict.",
  },
  {
    rule: "after a pass the builder follows its brief's delivery",
    home: { wake: "pass" },
    says: "Follow your brief's delivery for the reviewed version, then show its completion card.",
  },
] satisfies LedgerEntry[];
