import type { Card } from "@shared/cards";
import type { EmittedCardInput } from "../session/tools";

/**
 * Why a write on someone else's card that names a field only its author may
 * set is refused (docs/card-threads.md, "Shared cards"), on a revision and a
 * reply alike. What a card's script may read is its author's grant, and its
 * author hears what that script chooses; the files it hands the captain are
 * its author's too. holds_place is its author's declaration of how the card
 * takes its place, and asks_again only passes a refusal its author's own
 * question got. So the card keeps its own, and a write naming any is refused
 * rather than having them dropped with no word.
 */
export function authorOnlyRefusal(card: Card, raw: EmittedCardInput): string | undefined {
  const named = [
    raw.reads?.length && "reads",
    raw.sql?.length && "sql",
    raw.files?.length && "files",
    raw.holdsPlace && "holds_place",
    raw.asksAgain && "asks_again",
  ].filter(Boolean);
  if (named.length === 0) return undefined;
  const declared = [...(card.reads ?? []), ...(card.sql ?? [])];
  // i18n-exempt: a refusal served only to the writer's model, never shown to a person
  return [
    `${named.join(", ")} belong to the card's own author; leave them out of a contribution.`,
    raw.reads?.length || raw.sql?.length
      ? declared.length
        ? `Its body may use the reads and views the card declares: ${declared.join(", ")}.`
        : "The card declares no reads or views; a live card goes up as your own."
      : "",
    raw.files?.length ? "A file for the captain goes on a card of your own." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Why a write on someone else's card that names a field its own task and
 * author declare is refused (docs/card-threads.md, "Shared cards"), on a
 * revision and a line alike: a line cannot carry them, and a revision keeps
 * the card's own, so naming one is refused rather than dropped with no word.
 */
export function taskOwnedRefusal(raw: EmittedCardInput): string | undefined {
  const owned = [
    raw.requiredActions !== undefined && "required_actions",
    raw.planParts !== undefined && "parts",
    raw.riskDeclaration && "risk",
    raw.presentationRevision !== undefined && "presentation",
    raw.sinceSeen !== undefined && "since_seen",
    raw.validationDecision && "validation_request",
    raw.allows && "allows",
    raw.standing && "standing",
    (raw.browserButton !== undefined || raw.browserPage !== undefined || raw.browserHandoff) &&
      // i18n-exempt: a field name in a refusal served only to the writer's model
      "browser controls",
  ].filter(Boolean);
  if (owned.length === 0) return undefined;
  // i18n-exempt: a refusal served only to the writer's model, never shown to a person
  return `${owned.join(", ")} belong to the card's own task and author; leave them out of a contribution.`;
}
