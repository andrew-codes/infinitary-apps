import { cardSections } from "@shared/cardBodySections";
import type { CardSection } from "@shared/cardSectionName";
import type { Card } from "@shared/cards";
import { cardVersionOf } from "@shared/cardVersion";
import { SECTION_REFUSALS } from "../prompts/liveVoiceCall";

type SectionedCard = Pick<Card, "id" | "body" | "offerId" | "lifecycleId">;

/** A section as the voice was told of it: on which card, at which reading of it. */
type ToldSection = { cardId: string; reading: string; section: CardSection };

const readingOf = (card: SectionedCard, sections: readonly CardSection[]): string =>
  JSON.stringify([card.id, cardVersionOf(card) ?? "", sections]);

/**
 * One call's section handles (docs/live-voice/sections.md): a card's
 * sections get the next `s<N>` handles the first time the voice is told of
 * that version of the card, and keep them. A revised card's sections get new
 * ones, so a handle the voice read earlier never comes to name another
 * section, or the same name on a version it was never told of.
 */
export class CallSectionHandles {
  private readonly told = new Map<string, readonly string[]>();
  private readonly byHandle = new Map<string, ToldSection>();

  /** The handles of the card's sections, in reading order. */
  of(card: SectionedCard, sections: readonly CardSection[]): readonly string[] {
    const reading = readingOf(card, sections);
    const known = this.told.get(reading);
    if (known) return known;
    const handles = sections.map((section) => {
      const handle = `s${this.byHandle.size + 1}`;
      this.byHandle.set(handle, { cardId: card.id, reading, section });
      return handle;
    });
    this.told.set(reading, handles);
    return handles;
  }

  /**
   * The section `handle` names on the card in front as it is now, or why it
   * names none there: it was never given, it is another card's, or the card
   * changed since the voice was told of it.
   */
  section(
    handle: string,
    front: SectionedCard | undefined,
  ): { section: CardSection } | { refused: string } {
    const told = this.byHandle.get(handle.trim().toLowerCase());
    if (!told) return { refused: SECTION_REFUSALS.noHandle(handle.trim().slice(0, 40)) };
    if (!front || told.cardId !== front.id) return { refused: SECTION_REFUSALS.otherCard };
    if (told.reading !== readingOf(front, cardSections(front.body)))
      return { refused: SECTION_REFUSALS.changed };
    return { section: told.section };
  }
}
