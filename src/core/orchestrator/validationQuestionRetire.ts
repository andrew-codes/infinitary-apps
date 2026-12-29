import type { Card } from "@shared/cards";
import * as m from "@shared/i18n/messages.generated";
import { appTool } from "../axi/appToolWords";
import type { RetiredCheckAsk } from "../tasks/liveValidation";
import { escapeCardText } from "./cardText";

/** Each shown field as the Check approval panel names it (`crewmateCards`). */
const SHOWN_FIELD_WORDS: Record<RetiredCheckAsk["changed"][number], string> = {
  // i18n-exempt: served only to the crewmate in the report tool's receipt
  action: "what it does (Check)",
  // i18n-exempt: served only to the crewmate in the report tool's receipt
  resources: "what it uses",
  // i18n-exempt: served only to the crewmate in the report tool's receipt
  cost: "the cost of one run",
};

/**
 * INF-9366 finding 2: a plan that changed what a waiting check card showed,
 * or dropped its check, takes that card's buttons away when it is recorded,
 * so the captain cannot press a yes the app would refuse, and returns the
 * words the plan's answer adds so the crewmate asks again now. The card
 * stays up as a note keeping what it showed, as a refused click leaves it
 * (`CardActions`), and the crewmate revises it under the same id. A card
 * that listed several checks (INF-18616) keeps its other asks waiting, so the
 * answer names them for the same card.
 */
export function retireCheckQuestions(
  retired: readonly RetiredCheckAsk[],
  taskId: string,
  cards: { get(id: string): Card | undefined; put(card: Card): void },
): string {
  if (!retired.length) return "";
  const closed = new Set<string>();
  const lines = retired.map((ask) => {
    const card = ask.card ? cards.get(ask.card.id) : undefined;
    if (card?.taskId === taskId && card.actions.length > 0) {
      const listed = ask.card?.waiting !== undefined;
      closed.add(card.id);
      cards.put({
        ...card,
        actions: [],
        title: listed ? m.cardCheckListChangedTitle() : m.cardCheckChangedTitle(),
        body: `<p>${escapeCardText(listed ? m.cardCheckListChangedBody() : m.cardCheckChangedBody())}</p>${card.body}`,
      });
    }
    const open = card !== undefined && closed.has(card.id);
    const what = ask.changed.length
      ? // i18n-exempt: served only to the crewmate in the report tool's receipt
        `changes ${ask.changed.map((key) => SHOWN_FIELD_WORDS[key]).join(", ")}`
      : // i18n-exempt: served only to the crewmate in the report tool's receipt
        "drops the check";
    const where = open
      ? // i18n-exempt: served only to the crewmate in the report tool's receipt
        `; the app removed the buttons of card ${ask.card?.id}, which showed the check as asked`
      : "";
    // i18n-exempt: served only to the crewmate in the report tool's receipt
    return `This plan ${what} for check ${ask.scenario}, so its unanswered request ${ask.request} expired${where}.`;
  });
  const revise = retired.some((ask) => ask.card)
    ? // i18n-exempt: served only to the crewmate in the report tool's receipt
      ` and revise that same card through ${appTool("emit_card")}.validation_request`
    : "";
  const waiting = [...new Set(retired.flatMap((ask) => ask.card?.waiting ?? []))];
  const others = waiting.length
    ? // i18n-exempt: served only to the crewmate in the report tool's receipt
      `, naming with it the requests that card also listed, which still wait unanswered: ${waiting.join(", ")}`
    : "";
  // i18n-exempt: served only to the crewmate in the report tool's receipt
  return `. ${lines.join(" ")} To run a check that still needs approval, record a new check request with a new id${revise}${others}; a change to a field a card did not show keeps its question`;
}
