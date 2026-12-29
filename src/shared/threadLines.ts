/**
 * The app's own lines in a card's thread, written by the core as host
 * messages so every view draws the same words.
 */

import type { RevisionTarget } from "./cards.ts";
import * as m from "./i18n/messages.generated.ts";
import { type Said, said, wordedLine } from "./i18n/said.ts";

const REVISED_PREFIX = "revised: ";

/**
 * The line a revision wrote before it said what it changed
 * (`revisionLine` in the core): what a thread saved then reads.
 */
export function revisedLineWords(title: string): string {
  return `${REVISED_PREFIX}${title}`;
}

/**
 * Whether a host line is a revision's from before revisions kept their
 * change links, so it says its links are unavailable.
 */
export function isRevisedLine(text: string): boolean {
  return text.startsWith(REVISED_PREFIX);
}

/**
 * A host line's words in the reader's language: a revision's line saved as
 * "revised:" and its title names that title, as written, in the reader's
 * words; every other line reads as saved.
 */
export function hostLineShown(text: string): string {
  return isRevisedLine(text)
    ? m.cardRevisionLineSaved({ title: text.slice(REVISED_PREFIX.length) })
    : text;
}

/** A change link's region the app names by itself; a body link names a heading or a change. */
type NamedRegion = Exclude<RevisionTarget["region"], "body">;

/** The fact a change link to the title, the preview, the whole card or the buttons is worded from. */
export function regionLinkSaid(region: NamedRegion): Said {
  if (region === "title") return said("cardRevisionLinkTitle");
  if (region === "preview") return said("cardRevisionLinkPreview");
  if (region === "whole") return said("cardRevisionLinkWhole");
  return said("cardRevisionLinkButtons");
}

/**
 * A change link's words in the reader's language. Every saved link carries
 * its region, so a link to the title, the preview, the whole card or the
 * buttons is worded from it, however old the link. A body link the app named
 * by itself is worded from its saved fact; one saved before links kept that
 * fact reads its English. A heading's words read as their author wrote them.
 */
export function revisionTargetWords(
  target: Pick<RevisionTarget, "label" | "region" | "said">,
): string {
  const fact = target.region === "body" ? target.said : regionLinkSaid(target.region);
  return fact ? wordedLine({ text: target.label, said: fact }) : target.label;
}

/**
 * The line naming the work a captain's reply under a card started
 * (INF-3071's plan, its second change; INF-3060 finding 5: three replies on
 * crewmate cards went to the first mate, and nothing in their threads said
 * what became of them). The first mate names the card when it starts the
 * work (`spawn_crewmate`'s `from_card`), and the window links the task's key
 * as it links every key it draws.
 */
export function startedLineWords(key: string, queued: boolean): string {
  return queued
    ? `Your first mate filed ${key} from your reply here. It starts when its wait ends.`
    : `Your first mate started ${key} from your reply here.`;
}
