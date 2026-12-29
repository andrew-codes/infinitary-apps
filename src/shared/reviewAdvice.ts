/**
 * The advice on a Review finding card (docs/delivery-rigor.md, "Advising on
 * review findings"): the read-only review child of the reviewer that the
 * captain's Advise press starts. It judges the findings the card asks about,
 * never the change as a whole, and its one report is its verdict, so the
 * code-review machinery leaves it out as it does a plan's critique.
 */
export const REVIEW_ADVICE_SOURCE = "host:review-advice";

/** The id of the Advise action the host adds to a reviewer's own Review finding card. */
export const REVIEW_ADVICE_ACTION = "advise";

/** The question name the advice answers for a card that asks with its buttons alone. */
export const CARD_CHOICE_QUESTION = "choice";

export function isReviewAdvice(
  shape: { kind?: string; kind_source?: string } | null | undefined,
): boolean {
  return shape?.kind === "review" && shape.kind_source === REVIEW_ADVICE_SOURCE;
}

/**
 * Whether a card action asks another model to read the card before the
 * captain answers it: Critique on a ready plan card or Advise on a Review
 * finding card. The host alone adds either, its press answers nothing, and
 * no agent, body script, automatic choice or swipe presses it.
 */
export function asksSecondRead(action: { critique?: true; advise?: true }): boolean {
  return action.critique === true || action.advise === true;
}

const FINDING_CORRECT = ["yes", "partly", "no"] as const;
export const NEW_OPTIONS_MAX = 2;

/** The advice's typed verdict, its task's `result_schema`. */
export const REVIEW_ADVICE_VERDICT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["verdict", "questions", "blocked_reason"],
  properties: {
    verdict: { type: "string", enum: ["advised", "blocked"] },
    questions: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["question", "correct", "evidence", "pick", "new_options", "why"],
        properties: {
          question: { type: "string" },
          correct: { type: "string", enum: [...FINDING_CORRECT] },
          evidence: { type: "string" },
          pick: { type: "string" },
          new_options: {
            type: "array",
            maxItems: NEW_OPTIONS_MAX,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "label", "size"],
              properties: {
                id: { type: "string" },
                label: { type: "string" },
                size: { type: "string" },
              },
            },
          },
          why: { type: "string" },
        },
      },
    },
    blocked_reason: { type: "string" },
  },
} as const;

/** What the advice says of one question on the card. */
export type AdvisedQuestion = {
  /** The question's control name on the card, or `CARD_CHOICE_QUESTION`. */
  question: string;
  correct: (typeof FINDING_CORRECT)[number];
  evidence: string;
  /** The value of the option it would pick, or the id of one of its new options. */
  pick: string;
  new_options: { id: string; label: string; size: string }[];
  why: string;
};

export type ReviewAdviceVerdict = {
  verdict: "advised" | "blocked";
  questions: AdvisedQuestion[];
  blocked_reason: string;
};

/**
 * The verdict a report's result carries, already checked against the
 * schema by the report intake; anything else reads as none.
 */
export function reviewAdviceVerdictOf(result: unknown): ReviewAdviceVerdict | undefined {
  if (!result || typeof result !== "object") return undefined;
  const value = result as Partial<ReviewAdviceVerdict>;
  if (
    (value.verdict !== "advised" && value.verdict !== "blocked") ||
    !Array.isArray(value.questions)
  )
    return undefined;
  return {
    verdict: value.verdict,
    questions: value.questions,
    blocked_reason: typeof value.blocked_reason === "string" ? value.blocked_reason : "",
  };
}

/** The counts the card's Advice line and the record name. */
export type ReviewAdviceCounts = {
  findings: number;
  correct: number;
  /** Questions whose pick is not the option the card recommended when the advice was asked for. */
  picks: number;
  options: number;
};

/** The counts of a verdict, against the option each question recommended when the advice was asked for. */
export function adviceCounts(
  questions: readonly AdvisedQuestion[],
  recommended: Readonly<Record<string, string>>,
): ReviewAdviceCounts {
  return {
    findings: questions.length,
    correct: questions.filter((entry) => entry.correct === "yes").length,
    picks: questions.filter((entry) => {
      const marked = recommended[entry.question];
      return marked !== undefined && marked !== entry.pick;
    }).length,
    options: questions.reduce((sum, entry) => sum + entry.new_options.length, 0),
  };
}
