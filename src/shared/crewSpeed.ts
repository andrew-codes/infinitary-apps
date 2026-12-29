import { z } from "zod";
import { type Said, said, saidPart } from "./i18n/said.ts";
import type { ProviderCatalogEntry, SpeedOffer } from "./providers.ts";

/** Speed is separate from intelligence, reasoning, account choice and care. */
export const crewSpeedSchema = z.enum(["standard", "fast", "ultrafast"]);
export type CrewSpeed = z.infer<typeof crewSpeedSchema>;
export const SPEED_NAMES: Record<CrewSpeed, string> = {
  standard: "Standard",
  fast: "Fast",
  ultrafast: "Ultrafast",
};
/** How long an account's speed metadata or a reply's served speed counts: the daily catalog pass. */
export const SPEED_FRESH_MS = 24 * 60 * 60 * 1000;
export const speedSelectionSchema = z.object({
  requested: crewSpeedSchema,
  sent: crewSpeedSchema,
  /** Only a provider reply can confirm service. */
  confirmed: z.string().optional(),
  reason: z.string().optional(),
});
export type SpeedSelection = z.infer<typeof speedSelectionSchema>;

/** Whether a reply naming this tier says which speed it ran at (`SpeedOffer.defaultNamesSpeed`). */
export function tierConfirmsSpeed(
  offer: Pick<SpeedOffer, "tiers" | "defaultNamesSpeed">,
  tier: string,
): boolean {
  return offer.defaultNamesSpeed || tier !== offer.tiers.standard;
}

/** A speed's name as a provider's reply confirms it, its own word when it is none of ours. */
function confirmedName(confirmed: string): string {
  if (confirmed === "default") return "Standard";
  if (confirmed === "priority") return "Fast";
  if (confirmed === "ultrafast") return "Ultrafast";
  return confirmed;
}

/** The task record's line for the speed a crewmate's model was asked for, as a fact. */
export function speedNoteSaid(
  model: { provider: string; id: string; name?: string },
  selection: SpeedSelection,
  provider: ProviderCatalogEntry | undefined,
): Said {
  const speed = SPEED_NAMES[selection.requested];
  const lead =
    model.name !== undefined
      ? saidPart("recordNoteCrewSpeedRequestedOn", { model: model.name, speed })
      : saidPart("recordNoteCrewSpeedRequested", { speed });
  const confirmed = selection.confirmed ? confirmedName(selection.confirmed) : undefined;
  if (selection.reason)
    return confirmed
      ? said("recordNoteCrewSpeedStandardConfirmed", { lead, reason: selection.reason, confirmed })
      : said("recordNoteCrewSpeedStandard", { lead, reason: selection.reason });
  if (confirmed) return said("recordNoteCrewSpeedConfirmed", { lead, confirmed });
  return provider?.speedOffer?.defaultNamesSpeed === false
    ? said("recordNoteCrewSpeedUnnamed", { lead, provider: provider.name })
    : said("recordNoteCrewSpeedSent", { lead, sent: SPEED_NAMES[selection.sent] });
}
