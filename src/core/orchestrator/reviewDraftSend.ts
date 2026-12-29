import { formatList } from "@shared/i18n/format";
import { englishOf, said, saidPart } from "@shared/i18n/said";
import { type ReviewDraft, reviewerHandle } from "@shared/pullReview";
import {
  type Forge,
  type ForgeChange,
  type ForgePull,
  isSignInForgeFailure,
  isTransientForgeFailure,
} from "../forge";
import type { ChangeChecks } from "./changeChecks";
import type { ChangeContext } from "./changeContext";
import type { MergeAttempt } from "./changeMerge";
import { guidanceOutcome, type MergeGuard, reasonOf } from "./mergeOutcome";

/**
 * Mark the crew's review draft ready for review on the captain's approved
 * merge (docs/forge.md, "A project whose merges need a review"): only the
 * task's own draft at the approved version, at most once under one
 * approval, so a draft a person returned to after the click stays one
 * until a new click. The approval is read again in the forge's last look
 * before the ready request goes out, and the send is kept from that moment:
 * one whose answer never came is never sent again under the same approval.
 * Activity names who the host says it asked once ready. "sent" and
 * undefined let the merge go on: its checks and the review the host
 * requires hold it as for any pull request, and a sign-in the host lets
 * skip the review merges.
 */
export async function sendForReview(
  context: ChangeContext,
  checks: ChangeChecks,
  taskId: string,
  forge: Forge,
  change: ForgeChange,
  guard: MergeGuard,
): Promise<MergeAttempt | "sent" | undefined> {
  const kept = context.options.tasks.get(taskId)?.delivery?.reviewDraft;
  if (!kept || change.number === undefined || kept.number !== change.number) return undefined;
  if (!forge.markReady || !forge.pull || !guard.approval) return undefined;
  const approval = guard.approval;
  const label = forge.label(change);
  const pull = await forge.pull(change.number);
  checks.observeReview(taskId, pull);
  const sentHere = kept.sent?.approval === approval ? kept.sent : undefined;
  if (pull.readiness !== "draft") {
    // A send whose answer never came, and the host reads it ready: it went.
    if (sentHere?.unanswered) noteSent(context, taskId, forge, label, kept.number, sentHere, pull);
    return undefined;
  }
  if (sentHere)
    return {
      ok: false,
      // i18n-exempt: served to the crewmate in the merge answer, stays English
      text: sentHere.unanswered
        ? `Cannot merge yet: the ready request for ${label} under this approval got no answer, and it still reads as a draft. The app never sends it again under the same approval, since the host may have taken it and a person returned it to a draft; a new merge click does.`
        : `Cannot merge yet: ${label} is a draft again after the captain's click sent it for review. Someone returned it to a draft where the project lives, and the app does not mark it ready again under the same approval; a new merge click does.`,
      ...reasonOf(
        saidPart(sentHere.unanswered ? "settleChangeDraftUnanswered" : "settleChangeDraftAgain"),
      ),
      stop: "draft",
    };
  const attempt = { head: change.headSha, at: context.now(), approval, unanswered: true as const };
  let held: string | undefined;
  try {
    await forge.markReady(change, () => {
      held = guard.held?.() ?? guard.beforeDispatch(change.headSha, true);
      if (held) throw new Error(held);
      context.options.tasks.delivery.recordChangeEvidence(taskId, {
        reviewDraft: { number: kept.number, draft: true, sent: attempt },
      });
    });
  } catch (caught) {
    if (held) return guidanceOutcome(held);
    const message = caught instanceof Error ? caught.message : String(caught);
    return {
      ok: false,
      // i18n-exempt: served to the crewmate in the merge answer, stays English
      text: `Cannot send ${label} for review: ${message}`,
      problem: message,
      ...(isTransientForgeFailure(caught) ? { transient: true } : {}),
      ...(isSignInForgeFailure(caught)
        ? { signIn: context.signInFact(forge, context.options.tasks.get(taskId)?.repoId) }
        : {}),
    };
  }
  const after = await forge.pull(change.number).catch(() => undefined);
  if (after) checks.observeReview(taskId, after);
  noteSent(context, taskId, forge, label, kept.number, attempt, after);
  return "sent";
}

/**
 * Keep the answered send and say it in Activity, naming only the reviewers
 * the host reads as asked once the pull request is ready: who a draft said
 * would be asked, or who may approve under its rules, is a prediction, not
 * a request the host made.
 */
function noteSent(
  context: ChangeContext,
  taskId: string,
  forge: Forge,
  label: string,
  number: number,
  attempt: NonNullable<ReviewDraft["sent"]>,
  after: ForgePull | undefined,
): void {
  const asked = after && after.readiness !== "draft" ? after.review?.waitsOn : undefined;
  const { unanswered: _unanswered, asked: _asked, ...sent } = attempt;
  context.options.tasks.delivery.recordChangeEvidence(taskId, {
    reviewDraft: {
      number,
      draft: after?.readiness === "draft",
      sent: { ...sent, ...(asked ? { asked } : {}) },
    },
  });
  const place = forge.place ?? "";
  const fact = !asked?.length
    ? said("mergeSentForReviewUnnamed", { change: label, place })
    : said("mergeSentForReview", {
        change: label,
        place,
        who: formatList([...new Set(asked.map(reviewerHandle))]),
      });
  context.options.tasks.note(taskId, englishOf(fact), {
    news: true,
    feed: true,
    actor: "host",
    data: { feedLine: true, said: fact },
  });
}
