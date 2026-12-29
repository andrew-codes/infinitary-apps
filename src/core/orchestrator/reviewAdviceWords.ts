import type { AdvisedQuestion } from "@shared/reviewAdvice";
import { CARD_CHOICE_QUESTION } from "@shared/reviewAdvice";
import { appTool } from "../axi/appToolWords";
import type { AskedQuestion } from "./reviewAdviceDraw";

/** How the reviewer's notice of the advice opens. */
// i18n-exempt: served to the reviewer crewmate, stays English
export const REVIEW_ADVICE_OPENING = "The captain pressed Advise on your Review finding card";

/** One question of the advice as a line the reviewer reads. */
function adviceLineOf(entry: AdvisedQuestion): string {
  const options = entry.new_options.map(
    // i18n-exempt: served to the reviewer crewmate, stays English
    (option) => ` New option ${option.id}: ${option.label} (${option.size}).`,
  );
  // i18n-exempt: served to the reviewer crewmate, stays English
  return `- ${entry.question}: is the finding correct? ${entry.correct}. Evidence: ${entry.evidence} It would pick ${entry.pick}: ${entry.why}${options.join("")}`;
}

/**
 * The advice, as the reviewer hears it once: weigh each point against the
 * code, change the card where it agrees and say why where it does not, on
 * the same card.
 */
export function reviewAdviceWords(facts: {
  model?: string;
  cardId: string;
  earlier: boolean;
  questions: readonly AdvisedQuestion[];
  words?: string;
}): string {
  // i18n-exempt: a notice served to the reviewer crewmate, never shown to a person
  const by = facts.model ? ` on ${facts.model}` : "";
  // i18n-exempt: a notice served to the reviewer crewmate, never shown to a person
  return [
    `${REVIEW_ADVICE_OPENING} ${facts.cardId}, and an independent advisor${by} read it and the change, without your session.${facts.words?.trim() ? ` Their words with the press, verbatim: "${facts.words.trim()}".` : ""}${facts.earlier ? " It read an earlier version than the card shows now; weigh each point against the current card." : ""} Its advice, by each question's control name:`,
    ...facts.questions.map(adviceLineOf),
    "",
    "Weigh each point yourself against the change you read and the captain's words; you hear this advice once and nothing reads your answer but the captain. Where you agree that another option is better, move data-inf-recommended to it and rewrite your pick line. Where you agree that a new option belongs, add it to the question with its rough size and its row in the tradeoff table. Where you agree that the finding is wrong, take its question off the card and list it under Settled without asking you, with what was found and why it does not hold. Where you disagree, keep the question as it is and say why in one sentence under it.",
    `Then revise the same card with ${appTool("emit_card")}, under the same id, and add one folded section, <details><summary>Advice${facts.model ? ` from ${facts.model}` : ""}</summary>, holding each point in the advisor's own words with what you did about it. If no question is left, revise it into a note with no actions that says which findings you withdrew and why, and report a new review record at your assigned head without them. Otherwise report without a new review record once the card is revised, then stay idle.`,
  ].join("\n");
}

/** What the advisor's brief carries: never the builder's or the reviewer's session. */
export type ReviewAdviceFacts = {
  builderTitle: string;
  builderKey: string;
  goal: string;
  /** The captain's words the builder works from, verbatim. */
  userWords: string;
  /** The words the captain sent with the Advise press. */
  pressWords?: string;
  /** The card's thread so far, oldest first, one line each. */
  thread: string[];
  /** The card handed over whole under this file name, or its body when it could not be kept. */
  card: { file: string } | { body: string };
  /** What the card asks, with the option values the verdict names. */
  asked: AskedQuestion[];
  /** The findings for the captain as the review recorded them, one line each. */
  findings: string[];
  /** The version those findings read, which the advisor's working copy holds. */
  headSha: string;
  /** What the change is read against, when known: an earlier part's approved commit or a base branch. */
  base?: string;
  /** The builder's newest report, whole. */
  builderReport: string;
};

// i18n-exempt: served to the advisor crewmate, stays English
export const REVIEW_ADVICE_BRIEF_OPENING =
  "You are the advisor on a review's findings, not the reviewer or the builder";

function askedLines(asked: readonly AskedQuestion[]): string[] {
  return asked.map((question) => {
    const options = question.options
      // i18n-exempt: served to the advisor crewmate, stays English
      .map(
        (option) =>
          `${option.value} "${option.label}"${option.recommended ? " (recommended)" : ""}`,
      )
      .join("; ");
    // i18n-exempt: served to the advisor crewmate, stays English
    const name = question.name === CARD_CHOICE_QUESTION ? "the card's own buttons" : "its control";
    // i18n-exempt: served to the advisor crewmate, stays English
    return `- ${question.name} (${name}): ${JSON.stringify(question.label)}. Options: ${options}.`;
  });
}

/**
 * The advisor's brief (docs/delivery-rigor.md, "Advising on review
 * findings"; its words are scored by the eval under
 * `tests/review-advice-eval/`): is each finding right, is a better option
 * missing, and which option should be picked, answered once as a typed verdict.
 */
export function renderReviewAdviceBrief(facts: ReviewAdviceFacts): string {
  const file = "file" in facts.card ? facts.card.file : "";
  const where =
    "file" in facts.card
      ? [
          // i18n-exempt: served to the advisor crewmate, stays English
          `The Review finding card as the captain sees it is handed over whole as ${file}: its path is on this brief's "Attached file ${file}" line. Read it first.`,
        ]
      : [
          // i18n-exempt: served to the advisor crewmate, stays English
          "The Review finding card as the captain sees it, whole:",
          facts.card.body,
        ];
  // i18n-exempt: served to the advisor crewmate, stays English
  const against = facts.base ?? "the default branch";
  // i18n-exempt: served to the advisor crewmate in its brief, stays English
  return [
    `Goal: advise the captain on the review findings about "${facts.builderTitle}", and report one typed verdict.`,
    "Your verdict is the whole deliverable of this internal advice: emit no card, change nothing, commit nothing, push nothing.",
    "",
    `${REVIEW_ADVICE_BRIEF_OPENING}. A builder made a change, an independent reviewer read it and put the findings below to the captain, each as a question with options and a recommended one. The captain asked for a second opinion before answering. For each question, judge three things: is the finding true, is a better way to handle it missing from the options, and which option should the captain pick.`,
    "",
    "The captain's words the change was made for, verbatim:",
    facts.userWords.trim() || "(none recorded)",
    "",
    `The builder's goal: ${facts.goal}`,
    ...(facts.pressWords?.trim()
      ? ["", "The captain's words sent with the Advise press, verbatim:", facts.pressWords.trim()]
      : []),
    ...(facts.thread.length
      ? ["", "The card's thread so far, oldest first:", ...facts.thread]
      : []),
    "",
    ...where,
    "",
    "What the card asks, by control name, with each option's value:",
    ...askedLines(facts.asked),
    "",
    "The findings as the review recorded them:",
    ...(facts.findings.length
      ? facts.findings.map((finding) => `- ${finding}`)
      : ["(none recorded; read them on the card)"]),
    "",
    "The builder's last report, whole:",
    facts.builderReport.trim() || "(the builder has not reported)",
    "",
    `Your working copy is a fresh copy of the builder's change at ${facts.headSha}, the version the findings read. Read what it changes with git diff against its merge base with ${against}. Read its AGENTS.md first when it has one, and the documents it names for the code in question. The builder's task is ${facts.builderKey}; its record, read with ${appTool("tasks")} by that key, names its evidence folder. You do not have the builder's or the reviewer's session: judge the finding, not their reasoning. Run nothing that writes a file or reaches the network.`,
    "",
    "For each question:",
    "1. Open the code the finding names and follow it to what a person using the project would see. Say correct yes when it happens as the finding says, partly when it happens but not as widely, as often or as badly as said, and no when it does not happen. Evidence names the file and line, or the words, that settle it.",
    "2. Weigh each option by what it does for people using the project against its cost, how hard it is to undo, the captain's words and the approved plan. The words and the plan outrank your own taste.",
    "3. Offer a new option only when it is clearly better than every listed one for this change, in a dozen words at most with its rough size; never a rewording of a listed one. Most questions need none.",
    "4. Pick one option: a listed option's value exactly as written above, or your new option's id. Picking the recommended option is the right answer whenever it holds up; do not differ to be useful.",
    "5. Say why in one sentence a person can weigh without reading code.",
    "",
    "Answer every question above, each by its control name. Judge only these findings: raise no new ones about the change. Use blocked, with blocked_reason, only when you could not read the card or the change.",
    "",
    "Report once, with result: the JSON object your result shape gives. Your first report is your verdict: the app sends it to the reviewer once and closes this advice.",
  ].join("\n");
}
