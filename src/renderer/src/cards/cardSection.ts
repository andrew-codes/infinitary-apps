import { cardSections } from "@shared/cardBodySections";
import { findMatches } from "@shared/cardFind";
import { type CardSection, sameSection } from "@shared/cardSectionName";
import type { Card } from "@shared/cards";
import { cardVersionOf } from "@shared/cardVersion";
import { wordSaidBody } from "@shared/i18n/said";
import { appBodyOf } from "@shared/welcome";
import { cardReadyForCommands } from "../app/cardStage";
import { listRests, shownEntry } from "../app/stack";
import { useShellStore } from "../app/store";
import { FRAME_COLLECT_TIMEOUT_MS, type FrameController } from "../plugins/frames/frameController";
import { controllerOf } from "../plugins/frames/frameFocus";
import { closeCardFind, holds, shownStageEntry, useCardFind } from "./cardFind";
import { bodyFrameOf } from "./cardVisual";
import { revealInCard } from "./RevisionNavigation";

/**
 * Bringing a section of the shown card to the top of what is read of it
 * (docs/live-voice/sections.md), for a call's voice and for Go to a section.
 * It moves only while the window shows the very card and version the section
 * was read on, and only to a section the card's page draws as it was read;
 * otherwise nothing opens, scrolls or is lit.
 */

export type SectionWanted = {
  cardId: string;
  /** The version it was read on, as `cardVersionOf` writes it. */
  version: string | undefined;
  section: CardSection;
  /** A phrase to light in the section: its first match there. */
  words?: string;
};

export type SectionShown =
  /** `words` when a phrase was asked for: lit, or not in the section. */
  | { shown: true; words?: "lit" | "missing" }
  /** `changed`: that version of the card is not in front; `not-drawn`: its page draws no such section. */
  | { shown: false; why: "changed" | "not-drawn" };

const CHANGED: SectionShown = { shown: false, why: "changed" };
const NOT_DRAWN: SectionShown = { shown: false, why: "not-drawn" };

/** Counts the moves, so one a newer move overtook scrolls and lights nothing. */
let moves = 0;
/** Takes the lit phrase away. */
let unlight: (() => void) | null = null;

// Find draws its matches in the same two highlights as a section's phrase, so
// opening it overtakes a move like a newer one; its own marks come a frame later.
useCardFind.subscribe((find, before) => {
  if (!find.open || before.open) return;
  ++moves;
  unlight?.();
});

/** The card in front while it is the one and the version the section was read on. */
function wantedInFront(wanted: SectionWanted): Card | undefined {
  const shell = useShellStore.getState();
  const entry = shownEntry(shell);
  if (shell.view !== "home" || entry?.id !== wanted.cardId) return undefined;
  const card = shell.cards.find((open) => open.id === wanted.cardId);
  return card && cardVersionOf(card) === wanted.version ? card : undefined;
}

/**
 * The section as the card's page names it: a body the window words in its
 * own language draws the same sections in the same order by other names.
 */
function drawnSection(body: string, section: CardSection): CardSection | undefined {
  const saved = cardSections(body);
  const at = saved.findIndex((each) => sameSection(each, section));
  if (at < 0) return undefined;
  const worded = appBodyOf(body) ?? wordSaidBody(body).body;
  if (worded === body) return saved[at];
  const drawn = cardSections(worded);
  return drawn.length === saved.length ? drawn[at] : undefined;
}

/** How often a card opened over the list is looked at until it has arrived. */
const ARRIVAL_POLL_MS = 40;

/** Whether something carrying the entry still moves or grows it, so its boxes are not where they will rest. */
function moving(entry: HTMLElement): boolean {
  return document
    .getAnimations()
    .some(
      ({ effect, playState }) =>
        playState === "running" &&
        effect instanceof KeyframeEffect &&
        effect.target?.contains(entry),
    );
}

/** Opens the lit row's card in front of the resting list, and waits until it has arrived and stands still. */
async function openOverList(cardId: string, entry: HTMLElement): Promise<void> {
  useShellStore.getState().focusCard(cardId);
  const until = Date.now() + FRAME_COLLECT_TIMEOUT_MS;
  do await new Promise((resolve) => setTimeout(resolve, ARRIVAL_POLL_MS));
  while (
    (moving(entry) || !cardReadyForCommands(useShellStore.getState(), cardId)) &&
    Date.now() < until
  );
}

/** Resolves once the frame is tall enough to hold the box, or has had as long to grow as the window waits on its answers. */
function grownToHold(
  frame: HTMLIFrameElement,
  box: { top: number; height: number },
): Promise<void> {
  if (holds(frame, box)) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(giveUp);
      watch.disconnect();
      resolve();
    };
    const watch = new ResizeObserver(() => {
      if (holds(frame, box)) done();
    });
    const giveUp = setTimeout(done, FRAME_COLLECT_TIMEOUT_MS);
    watch.observe(frame);
  });
}

/**
 * Where the card scrolls to: the section's top, or as far on as the lit
 * phrase needs to be whole in sight when it sits below the first screen.
 */
export function sectionTop(
  section: { top: number },
  phrase: { top: number; height: number } | undefined,
  /** How much of the page is in sight at once, in the page's own pixels. */
  sight: number,
): number {
  if (!phrase) return section.top;
  return Math.max(section.top, Math.min(phrase.top, phrase.top + phrase.height - sight));
}

/** How much of the frame's page shows at once below the space a move leaves over it, in the page's pixels. */
function sightOf(frame: HTMLIFrameElement): number {
  const scroller = frame.closest<HTMLElement>("[data-card-body]");
  if (!scroller) return 0;
  const scale = frame.offsetWidth
    ? frame.getBoundingClientRect().width / frame.offsetWidth || 1
    : 1;
  const margin = Number.parseFloat(getComputedStyle(scroller).getPropertyValue("--space-6")) || 24;
  return Math.max(0, scroller.clientHeight - 2 * margin) / scale;
}

/** Keeps the phrase lit until the next key, or the next scroll once this move's own is over. */
function lightUntilMoved(frame: HTMLIFrameElement, controller: FrameController): () => void {
  const scroller = frame.closest<HTMLElement>("[data-card-body]");
  let rested: number | undefined;
  const off = () => {
    window.removeEventListener("keydown", off, true);
    scroller?.removeEventListener("scroll", scrolled);
    if (unlight === off) unlight = null;
    void controller.findMark(0, [], -1);
  };
  const scrolled = () => {
    // The move's last step reports its scroll after the move is over.
    if (rested !== undefined && scroller && Math.abs(scroller.scrollTop - rested) >= 1) off();
  };
  unlight = off;
  window.addEventListener("keydown", off, true);
  scroller?.addEventListener("scroll", scrolled, { passive: true });
  return () => {
    rested = scroller?.scrollTop;
  };
}

export async function showCardSection(wanted: SectionWanted): Promise<SectionShown> {
  const move = ++moves;
  unlight?.();
  const card = wantedInFront(wanted);
  if (!card) return CHANGED;
  const section = drawnSection(card.body, wanted.section);
  if (!section) return CHANGED;
  // Find's matches and a section's phrase are drawn by the same two highlights.
  closeCardFind();
  const entry = shownStageEntry();
  const frame = entry && bodyFrameOf(entry);
  const controller = frame && controllerOf(frame);
  if (!entry || !frame || !controller) return NOT_DRAWN;
  const here = () => move === moves && frame.isConnected && wantedInFront(wanted) !== undefined;
  if (listRests(useShellStore.getState())) {
    // Asked of the unseen page first, so a refused move leaves the list as it was;
    // where the section sits is asked again below, at the size the card opens at.
    const drawn = await controller.findSection(section, 0);
    if (!here()) return CHANGED;
    if (!drawn) return NOT_DRAWN;
    await openOverList(wanted.cardId, entry);
    if (!here()) return CHANGED;
  }
  const words = wanted.words?.trim();
  const read = words ? await controller.findRead() : undefined;
  if (!here()) return CHANGED;
  const box = await controller.findSection(section, read?.seq ?? 0);
  if (!here()) return CHANGED;
  if (!box) return NOT_DRAWN;
  const within = box.words;
  const match =
    words && read && within
      ? findMatches(read.text, words).find(
          (span) => span.start >= within.start && span.end <= within.end,
        )
      : undefined;
  // Ready before the page draws the phrase, so whatever overtakes the move takes it away.
  const settled = match && lightUntilMoved(frame, controller);
  const phrase =
    match && read
      ? await controller.findMark(read.seq, [[match.start, match.end]], 0, true)
      : undefined;
  if (move !== moves) return CHANGED;
  if (!phrase) unlight?.();
  const top = sectionTop(box, phrase, sightOf(frame));
  await grownToHold(frame, phrase ?? { top: box.top, height: Math.min(box.height, 1) });
  if (!here()) {
    if (move === moves) unlight?.();
    return CHANGED;
  }
  revealInCard(frame, top, false, here, settled);
  return { shown: true, ...(words ? { words: phrase ? "lit" : "missing" } : {}) };
}
