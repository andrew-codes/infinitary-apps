import type { KEYBOARD_COMMANDS } from "./keyboardCommands";

/**
 * The window moves a call's voice makes with its `press` tool, each by its
 * command's id (docs/live-voice.md, "Moving through the cards"). Only a
 * desktop window with the view switch gets `cards.view`, which can save its
 * list or stack preference. Putting the card in front aside and bringing
 * every card back save `minimized` as the minus does. The voice uses
 * `cards.minimize-all` only to bring cards back, never to put them aside.
 * Everything else changes only what the window shows: anything that answers
 * a card, starts work or changes any other setting stays out.
 */
export const VOICE_MOVES = [
  "cards.next",
  "cards.previous",
  "cards.next-new",
  "cards.go-to",
  "cards.show-section",
  "cards.view",
  "message.scroll-card-down",
  "message.scroll-card-up",
  "cards.maximize",
  "cards.thread",
  "cards.show-info",
  "cards.show-timeline",
  "cards.show-cards",
  "cards.show-files",
  "cards.show-activity",
  "cards.show-crewmate",
  "cards.show-browser",
  "cards.next-tab",
  "cards.previous-tab",
  "cards.minimize",
  "cards.minimize-all",
] as const satisfies readonly (keyof typeof KEYBOARD_COMMANDS)[];

export type VoiceMove = (typeof VOICE_MOVES)[number];

const MOVES: ReadonlySet<string> = new Set(VOICE_MOVES);

export function isVoiceMove(id: string): id is VoiceMove {
  return MOVES.has(id);
}

/**
 * What a call's voice does on the card in front with the same `press` tool
 * (docs/live-voice.md, "Answering the card in front"): pick an option, type
 * into a field or the card's own reply field, press a button, confirm a
 * button held for the captain's click once they said yes to its read-back
 * ("Buttons held for the click"), or reply in its thread. The home runs them
 * on the card's draft and its choice, never the window, and only on the card
 * in front of the window holding the call.
 */
export const VOICE_CARD_ACTS = [
  "card.pick",
  "card.type",
  "card.press",
  "card.confirm",
  "card.reply",
] as const;

export type VoiceCardAct = (typeof VOICE_CARD_ACTS)[number];

const CARD_ACTS: ReadonlySet<string> = new Set(VOICE_CARD_ACTS);

export function isVoiceCardAct(id: string): id is VoiceCardAct {
  return CARD_ACTS.has(id);
}

/**
 * Refusals only the voice hears, served to a model and so in English
 * (docs/i18n.md, "What stays English"), like the window's own refusals,
 * which `runVoiceMove` reads in the source language.
 */
export const VOICE_MOVE_REFUSALS = {
  // i18n-exempt: served to the call's voice, a model, never shown
  sayWhichSection: "Name the section by its handle from the card note",
  // i18n-exempt: served to the call's voice, a model, never shown
  noSectionsHere: "The card overlay shows no section; the card's window does",
  // i18n-exempt: served to the call's voice, a model, never shown
  noViewSwitch: "This screen has no view switch",
  // i18n-exempt: served to the call's voice, a model, never shown
  sayWhichView: "Name the view: list, stack or conversation",
  // i18n-exempt: served to the call's voice, a model, never shown
  scrollsNoFurther: "The card scrolls no further that way",
  // i18n-exempt: served to the call's voice, a model, never shown
  nothingPutAside: "No card is put aside",
  // i18n-exempt: served to the call's voice, a model, never shown
  sayWhichCard: "Say which card to show",
  notOnThisScreen: (title: string) =>
    // i18n-exempt: served to the call's voice, a model, never shown
    `"${title}" is not among the cards on this screen`,
  waitsOnItsAuthor: (title: string) =>
    // i18n-exempt: served to the call's voice, a model, never shown
    `"${title}" is off the stack, waiting on its author; it comes back once its author answers`,
  waitsForItsMerge: (title: string) =>
    // i18n-exempt: served to the call's voice, a model, never shown
    `"${title}" is off the stack, waiting for its change to merge; it comes back once the change merges`,
  waitsForATurnEnd: (title: string, writer: "firstmate" | "crewmate" | "author") =>
    // i18n-exempt: served to the call's voice, a model, never shown
    `"${title}" is off the stack until ${writer === "firstmate" ? "the first mate's" : writer === "crewmate" ? "its crewmate's" : "its author's"} turn ends; it comes back then`,
  notBroughtForward: (title: string) =>
    // i18n-exempt: served to the call's voice, a model, never shown
    `"${title}" could not be brought forward`,
  sectionCardChanged:
    // i18n-exempt: served to the call's voice, a model, never shown
    "The card in front is not the version you read that section on; read its sections in the newest card note",
  sectionNotDrawn: (name: string) =>
    // i18n-exempt: served to the call's voice, a model, never shown
    `The card does not show the section "${name}" now`,
} as const;

/**
 * A phone's own refusals of a voice move it has no view or nothing for
 * (docs/live-voice.md, "From a phone"), served to the voice and so in
 * English. Both phone kits read these and the shared subset of
 * `VOICE_MOVE_REFUSALS` from the generated contract. The home handles
 * view-switch refusals, so the phone kits never need those words.
 */
export const PHONE_VOICE_MOVE_REFUSALS = {
  // i18n-exempt: served to the call's voice, a model, never shown
  noCard: "No card is in front",
  // i18n-exempt: served to the call's voice, a model, never shown
  noOtherCard: "No other card is on the stack",
  // i18n-exempt: served to the call's voice, a model, never shown
  noNewCard: "No card is new",
  // i18n-exempt: served to the call's voice, a model, never shown
  fullSize: "This screen shows the card at its full size already",
  // i18n-exempt: served to the call's voice, a model, never shown
  noThread: "The card in front has no thread to turn to",
  // i18n-exempt: served to the call's voice, a model, never shown
  noTask: "The card in front belongs to no task, so it has no tabs",
  // i18n-exempt: served to the call's voice, a model, never shown
  noTab: "The card's task has no such tab on the phone",
  // i18n-exempt: served to the call's voice, a model, never shown
  noBrowserTab: "The phone has no Browser tab; the task's browser shows on the computer",
} as const;
