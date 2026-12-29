import { randomUUID } from "node:crypto";
import {
  CARD_REPLY_MAX_CHARS,
  CARD_WRITTEN_MAX,
  type CardAnswer,
  type CardSubmission,
  withAnythingElse,
} from "@shared/cardAnswers";
import type { CardDraft, CardDraftChange, CardDraftChanged } from "@shared/cardDrafts";
import { NOTE_DONE_ACTION_ID } from "@shared/cardLeave";
import { type QuestionForm, type QuestionOption, questionForms } from "@shared/cardQuestions";
import { opensSettings, takesTaskBrowser } from "@shared/cardShellClicks";
import type { Card, CardAction, ShellEffect } from "@shared/cards";
import { cardVersionOf } from "@shared/cardVersion";
import type { FrameAnswer } from "@shared/plugins/bridge";
import { asksSecondRead } from "@shared/reviewAdvice";
import type { VoiceCardAct } from "@shared/voiceMoves";
import type { CardClickHolds } from "../orchestrator/automaticChoice";
import { clickOnlyForVoice } from "../orchestrator/voiceClickOnly";
import { CARD_ACT_REFUSALS } from "../prompts/liveVoiceCall";
import { cardButtonsOf } from "./cardNote";
import type { VoicePressArgs } from "./voiceSession";

/**
 * A call's voice answering the card in front (docs/live-voice.md, "Answering
 * the card in front"), the way the captain's own hand would: a pick or typed
 * words go into the card's draft, the one writer every window's picks go
 * through, so every Mac and phone shows them; a press takes the core path
 * `infinitary-axi card act` takes, with the card's version as its offer and
 * opening, the draft's answers by name and the reply field's words as
 * `anything_else`; a reply goes into the card's thread. Every act runs only
 * on the card in front of the window holding the call, and a press only at
 * the version the voice was told and on a button that version shows. A
 * button held for the captain's click arms instead of pressing, and presses
 * only once the call confirms it after the voice's read-back and the
 * captain's next words (`Calls`, docs/live-voice.md, "Buttons held for the
 * click"); a click-only one is never pressed by voice.
 */

/** What the home does for a call's voice on a card; each press and reply is marked as the voice's by the host. */
export type VoiceCardHost = {
  /** The open card as the stage shows it, Decline and a note's button included. */
  card(cardId: string): Card | undefined;
  draft(cardId: string): CardDraft;
  changeDraft(cardId: string, change: CardDraftChange): CardDraftChanged;
  /** What the card's task holds on it for the captain's click, kept outside its buttons (`cardClickHolds`). */
  holds(card: Card): CardClickHolds;
  /** The card's choice; a refusal says why it did not go, and `effect` is what a window would open for it. */
  press(
    cardId: string,
    actionId: string,
    answers: CardAnswer[],
    submission: CardSubmission,
  ): { refusal?: string; effect?: ShellEffect };
  /** A note's one button, Got it or Done, with the reply field's words. */
  pressNote(
    cardId: string,
    answers: CardAnswer[],
    submission: CardSubmission,
  ): { refusal?: string };
  reply(cardId: string, words: string): { refusal?: string };
};

/**
 * What came of an act: words the voice says, a button pressed (with what a
 * window would open for it), a held button armed for its read-back, or why
 * nothing happened. `pressAgain` marks a refusal the voice mends itself by
 * pressing again with what the refusal names (`cardPressAgainResult`).
 */
export type VoiceCardActResult =
  | { changed: string }
  | { pressed: string; effect?: ShellEffect }
  | { armed: { button: string; label: string } }
  | { replied: true }
  | { refused: string; pressAgain?: true };

const CHOICE_KINDS = new Set(["radio", "checkbox", "select"]);

/**
 * A button only the captain's own click presses: one with an effect the host
 * runs, a care, a soft hold it passes, a critique, an advice, a put-off or a draft-bound
 * send. Each is the host's own, so no author or script makes one pressable.
 */
export function heldForClick(action: CardAction): boolean {
  return Boolean(
    action.effect ||
      action.care ||
      action.passes ||
      asksSecondRead(action) ||
      action.until ||
      action.sendDraft,
  );
}

/**
 * A button held for the captain's click, the one rule the press and the card
 * note share: one held by its own fields, one a marked yes rides on, any
 * button on a card a live validation question waits on, and the app's
 * Decline on a step only the captain can do, which drops the step.
 */
export function heldForVoice(action: CardAction, holds: CardClickHolds): boolean {
  return (
    heldForClick(action) ||
    holds.allowanceActions.includes(action.id) ||
    holds.validationDecision ||
    (holds.stepCard && action.declines === true)
  );
}

/**
 * How a call's voice may press a button: `yes`, only after its read-back and
 * the captain's next words (a button held for the click); `click`, never
 * (`clickOnlyForVoice`); undefined, at once.
 */
export type VoiceHold = "yes" | "click";

export function voiceHoldOf(
  action: CardAction,
  holds: CardClickHolds,
  answers?: readonly CardAnswer[],
  fromPhone = false,
): VoiceHold | undefined {
  if (clickOnlyForVoice(action, holds.skippingReviews, answers)) return "click";
  if (fromPhone && leftToTheComputer(action)) return "click";
  return heldForVoice(action, holds) ? "yes" : undefined;
}

/**
 * A button a phone's own tap leaves to the first mate's computer, so a call
 * from a phone leaves it there too (docs/live-voice.md, "From a phone"):
 * Settings and the other doors that open on the computer, a task's browser
 * the captain takes over there, and a Secrets decision, which asks for the
 * computer's own confirmation. A phone's tap sends a few Secrets choices
 * that hand nothing out, such as a bring's Don't bring; the voice leaves
 * those to the tap as well.
 */
export function leftToTheComputer(action: Pick<CardAction, "effect">): boolean {
  const effect = action.effect;
  return (
    opensSettings(action) ||
    takesTaskBrowser(action) ||
    (effect?.kind === "host" && effect.op === "secrets-decision")
  );
}

function refused(refusal: string): VoiceCardActResult {
  return { refused: refusal };
}

/**
 * The answer to a press or confirm that named no version of a card that has
 * one. A voice that sends no version, as Gemini 2.5 native audio did on
 * every press in the call replay, would otherwise hear that the card changed,
 * tell the captain so and have nothing to press again with; this names the
 * version and the button ids the card note gives.
 */
export function unversionedPress(card: Card): { refused: string; pressAgain: true } {
  return {
    refused: CARD_ACT_REFUSALS.noVersion(cardVersionOf(card) ?? "", cardButtonsOf(card)),
    pressAgain: true,
  };
}

function sameValues(a: readonly string[], b: readonly string[]): boolean {
  return JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}

function questionOf(card: Card, name: string | undefined): QuestionForm | undefined {
  if (name === undefined) return undefined;
  return questionForms(card.body).find((question) => question.name === name);
}

/** A change to the card's draft, or why the draft refused it. */
function changeDraft(
  host: VoiceCardHost,
  card: Card,
  draft: CardDraft,
  change: Pick<CardDraftChange, "answers" | "words">,
): VoiceCardActResult | undefined {
  const result = host.changeDraft(card.id, {
    since: draft.revision,
    ...(draft.lifecycle ? { lifecycle: draft.lifecycle } : {}),
    ...change,
  });
  if (!("refused" in result)) return undefined;
  return refused(
    result.refused === "closed" ? CARD_ACT_REFUSALS.closed : CARD_ACT_REFUSALS.tooLarge,
  );
}

/** A pick of one question's options, by value or, failing that, by the option's own words. */
function pick(
  host: VoiceCardHost,
  card: Card,
  draft: CardDraft,
  args: VoicePressArgs,
): VoiceCardActResult {
  const question = questionOf(card, args.question);
  if (!question) return refused(CARD_ACT_REFUSALS.noQuestion(args.question ?? ""));
  const asked = (args.value ?? "")
    .split("|")
    .map((value) => value.trim())
    .filter(Boolean);
  if (!CHOICE_KINDS.has(question.kind))
    return refused(CARD_ACT_REFUSALS.noOption(question.name, asked.join("|")));
  const options = asked.map(
    (value) =>
      question.options.find((option) => option.value === value) ??
      question.options.find((option) => option.label.toLowerCase() === value.toLowerCase()),
  );
  const missing = asked.find((_, at) => options[at] === undefined);
  if (missing !== undefined) return refused(CARD_ACT_REFUSALS.noOption(question.name, missing));
  const picked = options.filter((option) => option !== undefined);
  if (question.kind !== "checkbox" && picked.length > 1)
    return refused(CARD_ACT_REFUSALS.oneOption(question.name));
  const values = picked.map((option) => option.value);
  const held = draft.answers.find((answer) => answer.name === question.name);
  // A checkbox's Something else stays ticked beside other options; one option of a radio or select replaces it.
  const keep = question.kind === "checkbox" && held?.written ? { written: held.written } : {};
  const recommended = question.options
    .filter((option) => option.recommended)
    .map((option) => option.value);
  const labels = picked.map((option) => option.label);
  const answer: FrameAnswer = {
    name: question.name,
    values,
    ...(labels.some(Boolean) ? { labels } : {}),
    changed: Boolean(keep.written) || !sameValues(values, recommended),
    ...keep,
  };
  return (
    changeDraft(host, card, draft, { answers: [answer] }) ?? {
      // i18n-exempt: served only to the call's voice, which says it in its own words
      changed: values.length
        ? `picked ${picked.map((option) => `"${option.label || option.value}"`).join(", ")} for "${question.label || question.name}"`
        : `cleared the pick for "${question.label || question.name}"`,
    }
  );
}

/** Words into a question's field or Something else row, or with no question into the card's reply field. */
function type(
  host: VoiceCardHost,
  card: Card,
  draft: CardDraft,
  args: VoicePressArgs,
): VoiceCardActResult {
  const words = args.words;
  if (words === undefined) return refused(CARD_ACT_REFUSALS.noWords);
  if (args.question === undefined || args.question === "") {
    if (words.length > CARD_REPLY_MAX_CHARS) return refused(CARD_ACT_REFUSALS.tooLarge);
    return (
      changeDraft(host, card, draft, { words }) ?? {
        // i18n-exempt: served only to the call's voice, which says it in its own words
        changed: "typed the words into the card's reply field",
      }
    );
  }
  const question = questionOf(card, args.question);
  if (!question) return refused(CARD_ACT_REFUSALS.noQuestion(args.question));
  const said = words.trim();
  const named = `"${question.label || question.name}"`;
  if (!CHOICE_KINDS.has(question.kind)) {
    const answer: FrameAnswer = { name: question.name, values: [words], changed: said !== "" };
    return (
      changeDraft(host, card, draft, { answers: [answer] }) ?? {
        // i18n-exempt: served only to the call's voice, which says it in its own words
        changed: `typed the words into ${named}`,
      }
    );
  }
  if (!question.writeIn) return refused(CARD_ACT_REFUSALS.noWriteIn(question.name));
  if (said.length > CARD_WRITTEN_MAX) return refused(CARD_ACT_REFUSALS.tooLarge);
  const held = draft.answers.find((answer) => answer.name === question.name);
  // A checkbox's other ticks stay beside Something else; a radio or select picks the row alone.
  const values = question.kind === "checkbox" ? (held?.values ?? []) : [];
  const answer: FrameAnswer = {
    name: question.name,
    values,
    ...(question.kind === "checkbox" && held?.labels ? { labels: held.labels } : {}),
    changed: said !== "" || values.length > 0,
    ...(said ? { written: said } : {}),
  };
  return (
    changeDraft(host, card, draft, { answers: [answer] }) ?? {
      // i18n-exempt: served only to the call's voice, which says it in its own words
      changed: said
        ? `wrote the words in the Something else row of ${named}`
        : `cleared the Something else row of ${named}`,
    }
  );
}

/** The captain's own answer to a question: a pick or words, never a skip's Default. */
function hasAnswer(answers: readonly FrameAnswer[], name: string): boolean {
  const answer = answers.find((one) => one.name === name);
  return Boolean(
    answer &&
      !answer.skipped &&
      (answer.values.some((value) => value !== "") || (answer.written ?? "") !== ""),
  );
}

/**
 * What a press sends for each question the captain left untouched, as the
 * card's frame sends it on a click (`frameFormScript.ts`, `answerOf`): the
 * answer the body opens with (a checked option, a select's opening value, a
 * field's prefilled words), unchanged; else, for a question the captain may
 * skip (not required, with options its author marked), those options as its
 * Default, marked skipped (INF-4425). The draft holds only the captain's own
 * changes, so a question absent from it is untouched.
 */
function untouchedAnswers(forms: readonly QuestionForm[], draft: CardDraft): FrameAnswer[] {
  return forms.flatMap((question): FrameAnswer[] => {
    if (draft.answers.some((answer) => answer.name === question.name)) return [];
    const labelled = (options: QuestionOption[]) =>
      options.some((option) => option.label !== "")
        ? { labels: options.map((option) => option.label) }
        : {};
    if (question.opening.length > 0)
      return [
        {
          name: question.name,
          values: question.opening.map((option) => option.value),
          ...labelled(question.opening),
          changed: false,
        },
      ];
    const marked = question.options.filter((option) => option.recommended);
    if (question.required || marked.length === 0) return [];
    return [
      {
        name: question.name,
        values: marked.map((option) => option.value),
        ...labelled(marked),
        changed: false,
        skipped: true,
      },
    ];
  });
}

/**
 * A button the card in front shows at the version the voice read. One held
 * for the click arms unless the call `confirmed` it; a click-only one never
 * presses.
 */
function press(
  host: VoiceCardHost,
  card: Card,
  draft: CardDraft,
  args: VoicePressArgs,
  confirmed: boolean,
  fromPhone: boolean,
): VoiceCardActResult {
  const version = cardVersionOf(card);
  if (version !== undefined && !args.version?.trim()) return unversionedPress(card);
  if ((args.version ?? "") !== (version ?? "")) return refused(CARD_ACT_REFUSALS.changed);
  const asked = args.button ?? "";
  const buttons = cardButtonsOf(card);
  const button =
    buttons.find((one) => one.id === asked) ??
    buttons.find((one) => one.label.toLowerCase() === asked.trim().toLowerCase());
  if (!button) return refused(CARD_ACT_REFUSALS.noButton(asked));
  const action = card.actions.find((one) => one.id === button.id);
  const forms = questionForms(card.body);
  // As the window holds its recommended button while a required question
  // waits for an answer (StackedCard), the voice's press of it waits too.
  if (action?.default) {
    const open = forms.find(
      (question) =>
        question.required &&
        !hasAnswer(draft.answers, question.name) &&
        !(question.opening.length > 0 && !draft.answers.some((one) => one.name === question.name)),
    );
    if (open) return refused(CARD_ACT_REFUSALS.unanswered(open.label || open.name));
  }
  const answers = withAnythingElse(
    [...draft.answers, ...untouchedAnswers(forms, draft)],
    draft.words,
  );
  const submission: CardSubmission = {
    id: `voice-${randomUUID()}`,
    ...(card.offerId ? { offerId: card.offerId } : {}),
    ...(card.lifecycleId ? { lifecycleId: card.lifecycleId } : {}),
    input: { kind: "voice" },
  };
  if (button.id === NOTE_DONE_ACTION_ID && card.actions.length === 0) {
    const went = host.pressNote(card.id, answers, submission);
    return went.refusal ? refused(went.refusal) : { pressed: button.label };
  }
  if (!action) return refused(CARD_ACT_REFUSALS.clickOnly(button.label));
  const hold = voiceHoldOf(action, host.holds(card), answers, fromPhone);
  if (hold === "click")
    return refused(
      fromPhone && leftToTheComputer(action)
        ? CARD_ACT_REFUSALS.onTheComputer(button.label)
        : CARD_ACT_REFUSALS.clickOnly(button.label),
    );
  if (hold === "yes" && !confirmed) return { armed: { button: action.id, label: button.label } };
  const went = host.press(card.id, action.id, answers, submission);
  if (went.refusal) return refused(went.refusal);
  return { pressed: button.label, ...(went.effect ? { effect: went.effect } : {}) };
}

/**
 * Runs one act of a call's voice on the card in front (`front`, the card
 * the window holding the call shows), or says why nothing happened.
 * `confirmed` is the call's own word that this press of a held button
 * follows its arm, its read-back and the captain's next words (`Calls`);
 * `fromPhone`, that the call is a phone's, which leaves to the computer what
 * its own tap leaves there (`leftToTheComputer`).
 */
export function voiceCardAct(
  host: VoiceCardHost,
  front: string | undefined,
  act: Exclude<VoiceCardAct, "card.confirm">,
  args: VoicePressArgs,
  confirmed = false,
  fromPhone = false,
): VoiceCardActResult {
  const card = front ? host.card(front) : undefined;
  if (!card) return refused(CARD_ACT_REFUSALS.noCard);
  const draft = host.draft(card.id);
  if (act === "card.pick") return pick(host, card, draft, args);
  if (act === "card.type") return type(host, card, draft, args);
  if (act === "card.press") return press(host, card, draft, args, confirmed, fromPhone);
  const words = args.words?.trim() ?? "";
  if (!words) return refused(CARD_ACT_REFUSALS.noWords);
  const went = host.reply(card.id, words);
  return went.refusal ? refused(went.refusal) : { replied: true };
}
