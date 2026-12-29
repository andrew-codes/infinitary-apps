import type { RiskDimension } from "./cards";
import type { DecisionLastAnswer } from "./decisions";
import type { DecisionUseId } from "./decisionUses";
import { formatList, formatNumber } from "./i18n/format";
import * as m from "./i18n/messages.generated";
import { workKindWord } from "./modelWhy";
import { RISK_LABELS } from "./risk";

/**
 * The Decisions row's last answer in words (docs/decision-models.md, "The
 * surface"): the use that asked and what each of its questions came to,
 * from the catalog in the window's language. An option id is a typed fact
 * for the code that asked, never words for the person (#683).
 */

type Answer = { question: string; value: string };

/**
 * One question's options in words. `named` words every option outside the
 * fixed ones, which the question builds from the person's own computers or
 * models.
 */
function options(
  words: Record<string, () => string>,
  named?: () => string,
): (value: string) => string | null {
  return (value) =>
    Object.hasOwn(words, value) ? (words[value]?.() ?? null) : (named?.() ?? null);
}

/** Each answer by its question's id in the call; a question this build does not know says nothing. */
function byQuestion(
  questions: Record<string, (value: string) => string | null>,
): (answers: readonly Answer[]) => (string | null)[] {
  return (answers) =>
    answers.map(({ question, value }) =>
      Object.hasOwn(questions, question) ? (questions[question]?.(value) ?? null) : null,
    );
}

const unsure = m.settingsDecisionsAnswerUnsure;

/** Tagging asks one question per tag in one call, so the row counts the tags that fit. */
function tagWords(answers: readonly Answer[]): (string | null)[] {
  const fit = answers.filter((answer) => answer.value === "yes").length;
  if (fit > 0) return [m.settingsDecisionsAnswerTagsFit({ count: fit })];
  if (answers.some((answer) => answer.value === "no")) return [m.settingsDecisionsAnswerTagsNone()];
  return answers.length > 0 ? [unsure()] : [];
}

/**
 * The risk radar reading the model names for one direction, asked as
 * `reading`, or `reading_<n>` in rows an earlier build kept.
 */
function readingWords(value: string): string | null {
  const dimension = value.startsWith("ask-high-") ? value.slice("ask-high-".length) : "";
  if (Object.hasOwn(RISK_LABELS, dimension))
    return m.mergeReadingAskHigh({ dimension: RISK_LABELS[dimension as RiskDimension].label });
  return options({
    none: m.mergeReadingNone,
    "merge-all-low": m.mergeReadingAllLow,
    "merge-no-high": m.mergeReadingNoHigh,
    "ask-any-high": m.mergeReadingAskAnyHigh,
    "ask-not-all-low": m.mergeReadingAskNotAllLow,
    unsure,
  })(value);
}

/** What one direction's own words say about merging, asked as `words`. */
const wordsWords = options({
  permits: m.mergeWordsPermits,
  "permits-bans-some": m.mergeWordsPermitsBansSome,
  asks: m.mergeWordsAsks,
  "bans-some": m.mergeWordsBansSome,
  "bans-all": m.mergeWordsBansAll,
  nothing: m.mergeWordsNothing,
  unsure,
});

function mergeWords(answers: readonly Answer[]): (string | null)[] {
  return answers.map(({ question, value }) => {
    if (/^reading(_\d+)?$/.test(question)) return readingWords(value);
    if (question === "words") return wordsWords(value);
    if (question !== "merge") return null;
    if (value === "none") return m.mergeDirectionNone();
    if (value === "unsure") return m.mergeDirectionUnsure();
    if (value.startsWith("merge:d:")) return m.mergeDirectionPermit({ id: value.slice(6) });
    if (value.startsWith("ask:d:")) return m.mergeDirectionAsk({ id: value.slice(4) });
    return null;
  });
}

/**
 * Each use's questions, by the ids its own code asks them under and the
 * options they offer; `decisionAnswerWords.test.ts` holds every option of
 * every use's real questions to words.
 */
const USE_ANSWERS: Record<DecisionUseId, (answers: readonly Answer[]) => (string | null)[]> = {
  kind: byQuestion({ kind: workKindWord }),
  merge: mergeWords,
  "reply-checks": byQuestion({
    correction: options({
      review: m.settingsDecisionsAnswerProposeWorth,
      ordinary: m.settingsDecisionsAnswerProposeNothing,
      unclear: unsure,
    }),
  }),
  computer: byQuestion({
    computer: options(
      { usual: m.settingsDecisionsAnswerUsualPick, unsure },
      m.settingsDecisionsAnswerComputerNamed,
    ),
    ifNotNow: options({
      anyway: m.settingsDecisionsAnswerComputerKeep,
      wait: m.settingsDecisionsAnswerComputerWait,
      other: m.settingsDecisionsAnswerComputerOther,
      usual: m.settingsDecisionsAnswerUsualPick,
      unsure,
    }),
  }),
  awake: byQuestion({
    plugged: options({
      keep: m.settingsDecisionsAnswerAwakeKeep,
      sleep: m.settingsDecisionsAnswerAwakeSleep,
      usual: m.settingsDecisionsAnswerAwakeUsual,
      unsure,
    }),
    battery: options({
      keep: m.settingsDecisionsAnswerAwakeKeep,
      sleep: m.settingsDecisionsAnswerAwakeSleep,
      usual: m.settingsDecisionsAnswerAwakeUsual,
      unsure,
    }),
    clock: options({
      yes: m.settingsDecisionsAnswerAwakeTimed,
      no: m.settingsDecisionsAnswerAwakeAnyTime,
      unsure,
    }),
    which: options(
      { none: m.settingsDecisionsAnswerAwakeNone, unsure },
      m.settingsDecisionsAnswerAwakeNamed,
    ),
  }),
  reviewer: byQuestion({
    reviewer: options(
      { usual: m.settingsDecisionsAnswerUsualPick, unsure },
      m.settingsDecisionsAnswerReviewerNamed,
    ),
    ifNotNow: options({
      wait: m.settingsDecisionsAnswerReviewerWait,
      usual: m.settingsDecisionsAnswerUsualPick,
      unsure,
    }),
  }),
  "event-screen": byQuestion({
    screen: options({
      match: m.settingsDecisionsAnswerEventMatch,
      unrelated: m.settingsDecisionsAnswerEventUnrelated,
      unclear: unsure,
    }),
  }),
  "card-reader": byQuestion({
    "clear-sentences": options({
      passes: m.settingsDecisionsAnswerSentencesShort,
      fails: m.settingsDecisionsAnswerSentencesLong,
      unclear: m.settingsDecisionsAnswerSentencesUnsure,
    }),
    oriented: options({
      passes: m.settingsDecisionsAnswerOrientedSays,
      fails: m.settingsDecisionsAnswerOrientedUnsaid,
      unclear: m.settingsDecisionsAnswerOrientedUnsure,
    }),
    "next-step": options({
      passes: m.settingsDecisionsAnswerNextStepSays,
      fails: m.settingsDecisionsAnswerNextStepUnsaid,
      unclear: m.settingsDecisionsAnswerNextStepUnsure,
    }),
    // A last answer saved before INF-16227 replaced this reading still reads in words.
    "effect-stated": options({
      passes: m.settingsDecisionsAnswerOpeningSays,
      fails: m.settingsDecisionsAnswerOpeningUnsaid,
      unclear: m.settingsDecisionsAnswerOpeningUnsure,
    }),
  }),
  "saved-reset": byQuestion({
    reset: options({
      use: m.settingsDecisionsAnswerResetUse,
      wait: m.settingsDecisionsAnswerResetWait,
    }),
  }),
  tags: tagWords,
  "inside-job": byQuestion({
    job: options({
      inside: m.settingsDecisionsAnswerJobInside,
      outside: m.settingsDecisionsAnswerJobOutside,
      unsure,
    }),
  }),
  "action-review": byQuestion({
    review: options({
      allow: m.settingsDecisionsAnswerActionAllow,
      "block-data": m.settingsDecisionsAnswerActionData,
      "block-sign-in": m.settingsDecisionsAnswerActionSignIn,
      "block-rule": m.settingsDecisionsAnswerActionSoftDeny,
      "hard-deny": m.settingsDecisionsAnswerActionHardDeny,
      unsure,
    }),
  }),
};

/** A use's answers in words, as one list; null when this build has words for none of them. */
export function decisionAnswerWords(use: string, answers: readonly Answer[]): string | null {
  if (!Object.hasOwn(USE_ANSWERS, use)) return null;
  const words = USE_ANSWERS[use as DecisionUseId](answers).filter(
    (word): word is string => word !== null,
  );
  return words.length > 0 ? formatList(words) : null;
}

/**
 * The row's mono line. `useName` is the use's name in the window's
 * language, absent for a use neither this window nor its home names; a
 * last answer from a home before `decision-last-use` names no use, so the
 * line says its tokens alone rather than an option id.
 */
export function decisionLastAnswerLine(
  last: Pick<DecisionLastAnswer, "tokens" | "use" | "answers">,
  useName: string | undefined,
): string {
  const tokens = formatNumber(last.tokens);
  if (!last.use || !useName) return m.settingsDecisionsLastAnswerTokens({ tokens });
  const answer = decisionAnswerWords(last.use, last.answers ?? []);
  return answer
    ? m.settingsDecisionsLastAnswerSaid({ use: useName, answer, tokens })
    : m.settingsDecisionsLastAnswerUse({ use: useName, tokens });
}
