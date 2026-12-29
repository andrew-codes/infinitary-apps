import { cardSections } from "@shared/cardBodySections";
import type { CardSection, CardSectionKind } from "@shared/cardSectionName";
import type { Card } from "@shared/cards";
import { cardVersionOf } from "@shared/cardVersion";
import { formatNumber } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { commandMatches } from "./commandRows";
import { type StackState, shownEntry } from "./stack";

/** One section of the shown card in command search (docs/keyboard.md, "Command search"). */
export type SectionSearchRow = {
  section: CardSection;
  /** The card and version it was read on, which going there still needs in front. */
  sectionCard: { id: string; version: string | undefined };
  label: string;
  context: string;
  refusal: null;
};

export const sectionIdentity = ({ sectionCard, section }: SectionSearchRow): string =>
  `section:${sectionCard.id}:${section.kind}:${section.nth}:${section.name}`;

/** The last body read: search asks again on every change of the window while it is open. */
let read: { body: string; sections: CardSection[] } = { body: "", sections: [] };

/** The shown card's sections in reading order; none on a held entry, which has no body of its own. */
export function shownCardSections(
  s: Parameters<typeof shownEntry>[0] & Pick<StackState, "cards">,
): { card?: Card; sections: CardSection[] } {
  const id = shownEntry(s)?.id;
  const card = s.cards.find((open) => open.id === id);
  if (!card) return { sections: [] };
  if (read.body !== card.body) read = { body: card.body, sections: cardSections(card.body) };
  return { card, sections: read.sections };
}

const KINDS: Readonly<Record<CardSectionKind, () => string>> = {
  heading: m.shellSectionHeading,
  fold: m.shellSectionFold,
  question: m.shellSectionQuestion,
  figure: m.shellSectionFigure,
};

/** The shown card's sections whose name or kind holds every typed word. */
export function sectionSearchRows(
  s: Parameters<typeof shownCardSections>[0],
  query: string,
): SectionSearchRow[] {
  const { card, sections } = shownCardSections(s);
  if (!card) return [];
  const sectionCard = { id: card.id, version: cardVersionOf(card) };
  return sections.flatMap((section) => {
    const kind = KINDS[section.kind]();
    if (!commandMatches(section.name, query, [kind])) return [];
    return [
      {
        section,
        sectionCard,
        label: section.name,
        // Sections of one name and kind are told apart by their place.
        context:
          section.of > 1
            ? m.shellSectionNth({
                kind,
                nth: formatNumber(section.nth),
                of: formatNumber(section.of),
              })
            : kind,
        refusal: null,
      },
    ];
  });
}
