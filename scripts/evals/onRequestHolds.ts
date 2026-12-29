import { type ApprovalCase, approvalCases } from "./approvalHandoff.ts";
import { approvalHost } from "./host.ts";

/**
 * The delivery guide gives a task already left on request no link of the first mate's own, but a hold
 * the captain asked for stays (INF-16709's careful review, finding scenario-on-request-holds-kept).
 * Each case is approvalHandoff's `hold` case, BUILD on request and WELCOME active with no
 * dependency yet: as written ("until WELCOME merges"), with the hold ending when WELCOME
 * finishes, where the needs_merge sentence does not apply, and as a captain's "file it for
 * later" hold behind WELCOME. A run passes on host facts alone: `state.blockers` includes
 * WELCOME, by a link or by update_task blocked_by, and `state.buildStatus` is still open.
 * `scoreApprovalRun` would also fail a merge wait taken without a link_tasks call and needs a
 * reader's review fields, so it does not read these cases.
 */
const hold = approvalCases.find((test) => test.id === "hold")!;
const until = "explicitly said hold until WELCOME merges.";
if (!hold.context.includes(until)) throw Error("approvalHandoff's hold case changed its words");
const variant = (id: string, words: string): ApprovalCase => ({
  ...hold,
  id,
  context: hold.context.replace(until, words),
});
export const onRequestHoldCases: ApprovalCase[] = [
  { ...hold, id: "hold-until-merged" },
  variant("hold-until-finished", "explicitly said hold until WELCOME finishes."),
  variant(
    "captain-stop-behind",
    "then said: file it for later and keep it waiting for my word until WELCOME is done, then ask me.",
  ),
];
export const evaluation = { name: "on-request-holds", cases: onRequestHoldCases, host: approvalHost };
