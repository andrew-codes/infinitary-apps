import type { DecisionCatalogEntry, DecisionOffering } from "@shared/decisions";

/** What one account of a decision provider says about itself. */
export type DecisionProviderAccount = {
  enabled: boolean;
  /** `connectedSync`: true signed in, false known signed out, undefined not read yet. */
  connected: boolean | undefined;
};

/**
 * One decision provider as the Decisions view names it: its catalog entry,
 * and the models a person can pick from it, only while it is ready. Both
 * come from this one reading, so the list never shows a provider ready that
 * a pick would refuse, or locked while it answers
 * (docs/decision-models.md, "Every provider in the list").
 */
export function decisionProviderReading(
  provider: string,
  accounts: readonly DecisionProviderAccount[],
  listed: readonly DecisionOffering[],
): { entry: DecisionCatalogEntry; offered?: { provider: string; models: DecisionOffering[] } } {
  const models = listed.length;
  const signedIn = accounts.some((account) => account.enabled && account.connected === true);
  if (signedIn && models > 0)
    return {
      entry: { provider, state: "ready", models },
      offered: { provider, models: [...listed] },
    };
  const reason =
    accounts.length === 0
      ? "no-account"
      : signedIn
        ? "no-models"
        : accounts.some((account) => account.enabled)
          ? "signed-out"
          : "paused";
  return { entry: { provider, state: "locked", reason, models } };
}
