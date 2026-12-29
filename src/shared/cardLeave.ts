import { z } from "zod";
import type { CardPresentation } from "./cards";
import * as m from "./i18n/messages.generated.ts";
import {
  englishOf,
  type Said,
  type SaidPart,
  said,
  saidPart,
  saidSchema,
  saidWords,
  wordedLine,
  wordSaid,
} from "./i18n/said.ts";
import { formatDurationShort } from "./quotaSignals.ts";

/**
 * The ids that were the close control while every card had a ×. The 0.6.4
 * upgrade dropped them; `restoreCloseControls` puts them back as replies
 * (INF-3108), and the recorded corpora read an old click on one as a close.
 */
export const LEGACY_CLOSE_CONTROL_IDS: ReadonlySet<string> = new Set(["later", "keep", "dismiss"]);

/** INF-1879: the corner is presentation only; ending work always has a named button. */
export type CardLeaveKind = CardPresentation | "record" | "window-panel";
export const cardCornerSchema = z.object({
  icon: z.literal("minus"),
  label: z.string(),
  restWords: z.string(),
  /** The core's operation lets a view predict the same change without classifying the card again. */
  operation: z.enum(["aside", "read", "hide"]).optional(),
});
export type CardCornerWords = z.infer<typeof cardCornerSchema>;
type LeaveRow = CardCornerWords & {
  operation: "aside" | "read" | "hide";
};
const aside = {
  icon: "minus",
  get label() {
    return m.cardLeaveAside();
  },
  get restWords() {
    return m.cardLeaveAsideRest();
  },
  operation: "aside",
} as const;
const decisionAside = {
  icon: "minus",
  get label() {
    return m.cardLeaveAside();
  },
  get restWords() {
    return m.cardLeaveAsideDecisionRest();
  },
  operation: "aside",
} as const;
const hide = {
  icon: "minus",
  get label() {
    return m.cardLeaveHide();
  },
  get restWords() {
    return m.cardLeaveHideRest();
  },
  operation: "hide",
} as const;
export const CARD_LEAVE = {
  decision: decisionAside,
  // INF-2794: the minus only ever puts a card aside; a note ends on its own button.
  note: aside,
  attention: aside,
  record: hide,
  "window-panel": {
    icon: "minus",
    get label() {
      return m.cardLeaveHide();
    },
    get restWords() {
      return m.cardLeaveHidePanelRest();
    },
    operation: "hide",
  },
} as const satisfies Record<CardLeaveKind, LeaveRow>;

export function cardLeaveOperation(kind: CardLeaveKind): LeaveRow["operation"] {
  return CARD_LEAVE[kind].operation;
}

/** Only the core supplies live words; the window's own panels read their row directly. */
export function cardCornerOf(kind: CardLeaveKind): CardCornerWords {
  const row: LeaveRow = CARD_LEAVE[kind];
  return { icon: row.icon, label: row.label, restWords: row.restWords, operation: row.operation };
}
export function answerDoneRest(key: string): string {
  return m.cardAnswerDoneRest({ key });
}

/**
 * Every live note's one button (INF-2794): "Done" when the click closes its
 * task (the marked answer note of an active answer task), "Got it" otherwise.
 * The core decides and sends it, so the Mac and the phone draw the same thing.
 * It sends the words in its own language and the facts they were worded from
 * (`said`), so a window or phone that speaks another language words the
 * button in its own (docs/i18n.md, "Saved facts").
 */
export const noteDoneSchema = z.object({
  label: z.string(),
  restWords: z.string(),
  closesTask: z.boolean(),
  /** Absent from a core before the button was worded from the catalog, an ended card's Close included. */
  said: z.object({ label: saidSchema, restWords: saidSchema }).optional(),
});
export type NoteDone = z.infer<typeof noteDoneSchema>;
export function buttonLabel(labelSaid: SaidPart): { label: string; labelSaid: SaidPart } {
  return { label: englishOf(labelSaid), labelSaid };
}

export const GOT_IT = saidPart("cardGotIt");
export const ANSWER_DONE = saidPart("cardAnswerDone");
/** Got it's English, which the past card saves and the crewmate's read wake names. */
export const NOTE_GOT_IT_LABEL = englishOf(GOT_IT);
/**
 * Done's English, which an answer's past card saves and each reader words in
 * their own language, whatever the core speaks.
 */
export const ANSWER_DONE_LABEL = englishOf(ANSWER_DONE);
/** The id the note's button is recorded under, so its past card reads the label. */
export const NOTE_DONE_ACTION_ID = "note-done";
/**
 * The action a saved answer's Done records on its task's `card_resolved`
 * line. The note's own resolution is `close` for Done and Got it alike, so
 * this line is what tells them apart before the task's close is recorded.
 */
export const ANSWER_DONE_ACTION_ID = "answer-done";
/**
 * The action a signed-off card is recorded under (INF-2845, the captain's
 * direction A; the first mate's own cards since INF-6317): its author marked
 * the captain's line under it as saying they are done, and the card ended as
 * Done ends a saved answer, its past card saving Done's English as the label.
 */
export const SIGNED_OFF_ACTION_ID = "signed-off";

export function noteDoneOf(key: string | undefined, closesTask: boolean): NoteDone {
  if (closesTask && key)
    return noteDoneFrom(
      { label: ANSWER_DONE, restWords: said("cardAnswerDoneRest", { key }) },
      true,
    );
  const restWords = key ? said("cardGotItRestRecord", { key }) : said("cardGotItRest");
  return noteDoneFrom({ label: GOT_IT, restWords }, false);
}

/** Done on an answer whose task another card keeps open: it closes nothing, so it has no hint (outside #1940). */
export function heldAnswerDone(): NoteDone {
  return noteDoneFrom({ label: ANSWER_DONE, restWords: saidWords({ en: "" }) }, false);
}

/** A note's button worded in the process's language beside the facts it was worded from. */
export function noteDoneFrom(facts: NonNullable<NoteDone["said"]>, closesTask: boolean): NoteDone {
  const word = (fact: Said) => wordSaid(fact) ?? englishOf(fact);
  return { label: word(facts.label), restWords: word(facts.restWords), closesTask, said: facts };
}

/** The note's button in the process's language, from the facts the core sent beside its words. */
export function wordedNoteDone(done: NoteDone): Pick<NoteDone, "label" | "restWords"> {
  return {
    label: wordedLine({ text: done.label, said: done.said?.label }),
    restWords: wordedLine({ text: done.restWords, said: done.said?.restWords }),
  };
}

/**
 * The app's own way to say no on a decision (INF-3108, revised INF-9684): the
 * captain's answer "none of these choices", pressed like any choice and
 * recorded under this id, with their typed words saying why. The core adds it
 * (`withAppDecline`); no author declares it.
 */
export const DECLINE_ACTION_ID = "app-decline";
export const DECLINE = saidPart("cardDecline");
export const DECLINE_LABEL = englishOf(DECLINE);

/**
 * How a card ended, carried beside the action it records (INF-1898). An
 * author may declare any id, including one spelled like an ending the app
 * records (`closed`, `answer-done`, `signed-off`, `settled-by-reply`), so
 * every reader tells an ending apart by `how`, never by the action's
 * spelling. `action` stays the string saved before this field existed, so
 * records written earlier and readers of `action` alone still read it.
 */
export type CardResolutionHow =
  | "chose"
  | "answer-done"
  | "signed-off"
  | "settled"
  | "author-withdrawal"
  | "duplicate";
export type CardResolved = { how: CardResolutionHow; action: string };

/** Endings that take the ask back rather than answer it; `how` may be read from a saved event. */
export function withdrawsAsk(how: string): boolean {
  return how === "author-withdrawal" || how === "duplicate";
}

/** A recorded wait age is information, never a deadline. */
export function answerWaitWords(since: number, now: number): string {
  return m.taskStatusAnswerReadyWaiting({
    duration: formatDurationShort(Math.max(0, now - since)),
  });
}
