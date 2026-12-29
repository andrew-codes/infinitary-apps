import { escapeHtml } from "@shared/cardBodyMarkup";
import { questionForms } from "@shared/cardQuestions";
import { type FactDotState, factDotSvg } from "@shared/factDot";
import * as m from "@shared/i18n/messages.generated";
import { type Said, said, saidMark } from "@shared/i18n/said";
import { ADVICE_BLOCK, ADVICE_LINE } from "@shared/quietRevision";
import {
  type AdvisedQuestion,
  CARD_CHOICE_QUESTION,
  REVIEW_ADVICE_ACTION,
} from "@shared/reviewAdvice";
import type { ReviewAdvice, ReviewAdviceRun } from "../storage/taskRecordTypes";
import { secondReadOffer, unfinishedFact } from "./secondReads";

/** One question a finding card asks, with the options its answer can name. */
export type AskedQuestion = {
  name: string;
  label: string;
  options: { value: string; label: string; recommended: boolean }[];
};

/**
 * What a finding card asks: each question in its body by its control name,
 * or, when the body asks none, the card's own choices as one question.
 */
export function askedQuestions(card: {
  title: string;
  body: string;
  actions: readonly { id: string; label?: string; default?: boolean; advise?: true }[];
}): AskedQuestion[] {
  const asked = questionForms(card.body)
    .filter((form) => form.options.length > 0)
    .map(({ name, label, options }) => ({ name, label, options }));
  if (asked.length > 0) return asked;
  return [
    {
      name: CARD_CHOICE_QUESTION,
      label: card.title,
      options: card.actions
        .filter((action) => !action.advise)
        .map((action) => ({
          value: action.id,
          label: action.label ?? action.id,
          recommended: action.default === true,
        })),
    },
  ];
}

/** The option each question recommends, by control name; a question that marks none has no entry. */
export function recommendedPicksOf(asked: readonly AskedQuestion[]): Record<string, string> {
  return Object.fromEntries(
    asked.flatMap(({ name, options }) => {
      const marked = options.find((option) => option.recommended);
      return marked ? [[name, marked.value]] : [];
    }),
  );
}

/**
 * The Advise action a finding card offers, by its advice as it stands: none
 * while advice runs or once it is done on this very version; Advise again
 * once finished advice read an earlier one.
 */
export function adviseActionFor(
  run: ReviewAdviceRun | undefined,
  version: string,
): { id: string; label: string; advise: true } | undefined {
  const offer = secondReadOffer(run, version);
  if (!offer) return undefined;
  return {
    id: REVIEW_ADVICE_ACTION,
    label: offer === "again" ? m.cardReviewAdviceAgain() : m.cardReviewAdvice(),
    advise: true,
  };
}

/**
 * Whether done advice read an earlier version than the card shows with no
 * reviewer having heard it: a revision after they did is their answer to it,
 * so the card still counts what the advice said.
 */
function unheardEarlier(run: ReviewAdviceRun | undefined, version: string): boolean {
  return run?.version !== version && run?.toldAt === undefined;
}

const ADVICE_UNFINISHED: Parameters<typeof unfinishedFact>[1] = {
  running: (facts) => said("cardReviewAdviceRunning", facts),
  starting: said("cardReviewAdviceStarting"),
  noModel: said("cardReviewAdviceNoModel"),
  picked: (facts) => said("cardReviewAdvicePickedMiss", facts),
  stopped: said("cardReviewAdviceStopped"),
  blocked: (facts) => said("cardReviewAdviceBlocked", facts),
  failed: said("cardReviewAdviceFailed"),
};

/** The line's state dot: running, done and in agreement, done with something else to weigh, read an earlier version, or not run. */
function adviceDot(run: ReviewAdviceRun, version: string): FactDotState {
  if (run.state === "running") return "running";
  if (run.state === "not-run") return "warn";
  if (unheardEarlier(run, version)) return "idle";
  const { findings = 0, correct = 0, picks = 0, options = 0 } = run.counts ?? {};
  return correct === findings && picks === 0 && options === 0 ? "ok" : "warn";
}

function adviceFact(run: ReviewAdviceRun, version: string): Said {
  const unfinished = unfinishedFact(run, ADVICE_UNFINISHED);
  if (unfinished) return unfinished;
  const model = run.model ?? "";
  if (unheardEarlier(run, version)) return said("cardReviewAdviceEarlier", { model });
  const { findings = 0, correct = 0, picks = 0, options = 0 } = run.counts ?? {};
  return said("cardReviewAdviceDone", {
    model,
    findings: String(findings),
    correct: String(correct),
    picks: String(picks),
    options: String(options),
  });
}

/** The card's one Advice line, in the app's words, with its state dot; empty while none was asked for. */
export function adviceLine(run: ReviewAdviceRun | undefined, version: string): string {
  if (!run) return "";
  const state = adviceDot(run, version);
  return `<p class="inf-review-advice" data-inf-review-advice data-state="${state}">${factDotSvg(state)}${saidMark(adviceFact(run, version))}</p>`;
}

const CORRECT_WORDS = {
  yes: "cardReviewAdviceFindingYes",
  partly: "cardReviewAdviceFindingPartly",
  no: "cardReviewAdviceFindingNo",
} as const satisfies Record<AdvisedQuestion["correct"], string>;

/**
 * The advice as it was given, question by question, for a card whose review
 * closed before its reviewer answered it: the app draws it unchanged, and a
 * new option is chosen by writing it in.
 */
export function adviceBlock(
  run: ReviewAdviceRun | undefined,
  asked: readonly AskedQuestion[],
): string {
  if (run?.state !== "done" || !run.questions?.length) return "";
  const parts = run.questions.map((entry) => {
    const question = asked.find((each) => each.name === entry.question);
    const picked =
      question?.options.find((option) => option.value === entry.pick)?.label ??
      entry.new_options.find((option) => option.id === entry.pick)?.label ??
      entry.pick;
    const line = (fact: Said, after = "") =>
      `<li>${saidMark(fact)}${after ? ` ${escapeHtml(after)}` : ""}</li>`;
    return [
      `<p><strong>${escapeHtml(question?.label || entry.question)}</strong></p>`,
      "<ul>",
      line(said(CORRECT_WORDS[entry.correct]), entry.evidence),
      line(said("cardReviewAdvicePick", { option: picked }), entry.why),
      ...entry.new_options.map(({ label, size }) =>
        line(
          said("cardReviewAdviceNewOption", { option: size.trim() ? `${label} (${size})` : label }),
        ),
      ),
      "</ul>",
    ].join("");
  });
  const writeIn = run.questions.some((entry) => entry.new_options.length > 0)
    ? `<p class="inf-muted">${saidMark(said("cardReviewAdviceWriteIn"))}</p>`
    : "";
  return `<section class="inf-review-advice-block" data-inf-review-advice-block><h3>${saidMark(said("cardReviewAdviceBlock", { model: run.model ?? "" }))}</h3>${parts.join("")}${writeIn}</section>`;
}

/**
 * A finding card with its Advise button, Advice line and, once its review
 * closed on advice the reviewer never answered, the advice itself, as the
 * record has them; what the host drew before goes first.
 */
export function drawnWithAdvice<
  C extends {
    title: string;
    body: string;
    actions: { id: string; label?: string; default?: boolean; advise?: true }[];
  },
>(card: C, advice: ReviewAdvice, reviewerClosed: boolean): C {
  const { run, version } = advice;
  const authored = card.body.replace(ADVICE_BLOCK, "").replace(ADVICE_LINE, "");
  const unanswered = reviewerClosed && (run?.version === version || unheardEarlier(run, version));
  const drawn = [
    ...(unanswered ? [adviceBlock(run, askedQuestions({ ...card, body: authored }))] : []),
    adviceLine(run, version),
  ].join("");
  const own = card.actions.filter((action) => !action.advise);
  const advise = adviseActionFor(run, version);
  return {
    ...card,
    body: drawn ? `${authored.replace(/\s+$/, "")}${drawn}` : authored,
    // Last, so the footer draws it left of the default and ⌘2 presses it.
    actions: advise ? [...own, advise] : own,
  };
}
