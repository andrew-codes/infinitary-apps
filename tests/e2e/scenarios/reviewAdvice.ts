import {
  REVIEW_ADVICE_BRIEF_OPENING,
  REVIEW_ADVICE_OPENING,
} from "../../../src/core/orchestrator/reviewAdviceWords";
import type { ReviewAdviceVerdict } from "../../../src/shared/reviewAdvice";
import type { Scenario } from "../mockProvider";
import { answering } from "../providerRequest";
import { liveReviewAnswer, MOCK_REVIEW_ASK_CARD, REVIEW_BRIEF_MARKER } from "./reviewedTier";

/**
 * Advice on a reviewer's Review finding card. A journey names it before
 * `reviewedTier`, whose builder, reviewer and finding card it reads: the
 * advisor the Advise press starts reports `REVIEW_ADVICE_VERDICT`, and the
 * reviewer, told the advice once, revises the same card with it folded in.
 */

/** The advisor's typed verdict: the finding holds only in part, and a smaller option is missing. */
const REVIEW_ADVICE_VERDICT: ReviewAdviceVerdict = {
  verdict: "advised",
  questions: [
    {
      question: "later-copy",
      correct: "partly",
      evidence: "src/meter.ts:40 says Later only until the first reading.",
      pick: "dash",
      new_options: [{ id: "dash", label: "Show a dash until the first reading", size: "one line" }],
      why: "A dash says nothing is read yet and needs no new word.",
    },
  ],
  blocked_reason: "",
};
export const REVIEW_ADVICE_NEW_OPTION = "Show a dash until the first reading";
export const REVIEW_ADVICE_WHY = "A dash says nothing is read yet and needs no new word.";
export const REVIEW_ADVICE_FOLD = "What the advice said";
/** Press words that keep the advisor's step open on the model, so the advice runs on. */
export const REVIEW_ADVICE_HOLD_WORDS = "Take your time with the empty meter";
/** Press words that make the advisor report blocked, advice that did not run. */
export const REVIEW_ADVICE_BLOCK_WORDS = "Read the card alone";
export const REVIEW_ADVICE_BLOCKED_REASON = "the card names no file to read";
/** The person's reply under the card that has its reviewer pass the rest, which closes the review. */
export const REVIEW_ADVICE_PASS_WORDS = "Nothing else to fix, pass the review.";
export const REVIEW_ADVICE_PASS_ANSWER = "Passing it; this question stays with you.";

/** What the reviewer question says of an Advise press (`src/core/orchestrator/reviewerChoice.ts`). */
const REVIEWER_QUESTION = "review_started: the person pressed the Advise button";

const revisedBody = MOCK_REVIEW_ASK_CARD.body
  .replace(' value="change" data-inf-recommended', ' value="change"')
  .replace(
    "</label><p>The reviewer picks Nothing yet, because you retired Later.</p>",
    `</label><label><input type="radio" name="later-copy" value="dash" data-inf-recommended> ${REVIEW_ADVICE_NEW_OPTION}, one line</label><p>The reviewer now picks the dash, because it needs no new word.</p>`,
  )
  .concat(
    `<details><summary>${REVIEW_ADVICE_FOLD}</summary><ul><li>${REVIEW_ADVICE_WHY} Agreed: added the dash and moved the recommendation to it.</li></ul></details>`,
  );

export const reviewAdvice: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream, latestUserTail, hasToolResults }) => {
    if (isFirstmate || !wantsStream) return undefined;
    // The reviewer question a press with words asks carries the builder's title,
    // whose marker `reviewedTier` would take for the builder's own turn.
    if (body.includes(REVIEWER_QUESTION)) return { text: "usual" };
    if (body.includes(REVIEW_ADVICE_BRIEF_OPENING)) {
      if (hasToolResults) return { text: "done" };
      if (body.includes(REVIEW_ADVICE_HOLD_WORDS)) return { held: true };
      const result: ReviewAdviceVerdict = body.includes(REVIEW_ADVICE_BLOCK_WORDS)
        ? { verdict: "blocked", questions: [], blocked_reason: REVIEW_ADVICE_BLOCKED_REASON }
        : REVIEW_ADVICE_VERDICT;
      return { calls: [{ name: "report", args: { text: "Advised on the finding.", result } }] };
    }
    if (!body.includes(REVIEW_BRIEF_MARKER)) return undefined;
    if (latestUserTail.includes(REVIEW_ADVICE_OPENING)) {
      if (hasToolResults) return { text: "done" };
      return {
        calls: [
          { name: "emit_card", args: { ...MOCK_REVIEW_ASK_CARD, body: revisedBody } },
          { name: "report", args: { text: "Revised the card with the advice folded in." } },
        ],
      };
    }
    if (latestUserTail.includes(REVIEW_ADVICE_PASS_WORDS)) {
      const pass = liveReviewAnswer(body, hasToolResults);
      if (!("calls" in pass) || !pass.calls) return pass;
      return {
        calls: [
          {
            name: "emit_card",
            args: {
              ...MOCK_REVIEW_ASK_CARD,
              reply: REVIEW_ADVICE_PASS_ANSWER,
              ...answering(latestUserTail),
            },
          },
          ...pass.calls,
        ],
      };
    }
    return undefined;
  };
