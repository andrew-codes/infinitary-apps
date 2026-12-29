import type { Card } from "@shared/cards";
import { type Said, type SaidPart, said, saidLine, saidList, saidPart } from "@shared/i18n/said";
import { askedChange, asksTheSame } from "@shared/quietRevision";
import { revisionPlaces } from "./cardNavigation";

/** How many sections the line names before it counts the rest. */
const NAMED_AREAS = 3;

type Version = Pick<Card, "title" | "body" | "actions" | "pictures">;

/**
 * The thread line a revision writes (INF-11335): what the revision changed -
 * the title, the question, the text under no heading, each section by its
 * heading, the choices - and, when it left what a decision asks alone
 * (`asksTheSame`), that the question and its choices are unchanged. It is
 * saved in English beside the fact it was worded from, so the window words
 * it in its own language when it shows it, and a thread written before a
 * language change follows it (docs/i18n.md, "Saved facts").
 */
export function revisionLine(previous: Version, next: Version): { text: string; said: Said } {
  return saidLine(revisionLineSaid(previous, next));
}

function revisionLineSaid(previous: Version, next: Version): Said {
  const asked = askedChange(previous, next);
  const { places } = revisionPlaces(previous, next);
  const items: SaidPart[] = [];
  const named: SaidPart[] = [];
  let text = false;
  for (const place of places) {
    if (place.kind === "title") items.push(saidPart("cardRevisionLineTitle"));
    else if (place.kind === "whole") items.push(saidPart("cardRevisionLineCard"));
    else if (place.kind === "buttons") continue;
    else if (place.kind === "preview") items.push(saidPart("cardRevisionLinePreview"));
    else if (place.kind === "unnamed" || !place.label) text = true;
    else
      named.push(
        place.number === undefined
          ? saidPart("cardRevisionLineNamed", { name: place.label })
          : saidPart("cardRevisionLineNamedNumbered", { name: place.label, number: place.number }),
      );
  }
  if (asked?.question) items.push(saidPart("cardRevisionLineQuestion"));
  if (text) items.push(saidPart("cardRevisionLineText"));
  items.push(...named.slice(0, NAMED_AREAS));
  if (named.length > NAMED_AREAS)
    items.push(saidPart("cardRevisionLineMoreSections", { count: named.length - NAMED_AREAS }));
  if (places.some((place) => place.kind === "buttons"))
    items.push(saidPart("cardRevisionLineChoices"));
  const [first = saidPart("cardRevisionLineCard"), ...rest] = items;
  const parts = saidList([first, ...rest]);
  return asksTheSame(previous, next)
    ? said("cardRevisionLineQuiet", { parts })
    : said("cardRevisionLineChanged", { parts });
}
