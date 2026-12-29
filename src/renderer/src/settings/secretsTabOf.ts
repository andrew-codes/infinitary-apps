import type { RestartLock } from "@shared/channels/secrets";
import type { ThisMac } from "@shared/devices";
import { isView } from "../devices/viewWords";
import { ReadRound } from "../plugins/reads/oneTime";

/**
 * What Settings → Secrets holds on this window (docs/secrets.md, "A build
 * without protected storage"; docs/task-browser.md, "Signed-in sites"):
 *
 * - `secrets`: the first mate's computer keeps protected storage, so the
 *   whole page, Signed-in sites last.
 * - `update-there`: a window on another computer whose first mate predates
 *   `secrets-from-a-view`, so one line saying to update it there, then
 *   Signed-in sites.
 * - `sites-only`: no protected storage, but that computer keeps task
 *   browsers, so one line saying it keeps no protected secrets, then
 *   Signed-in sites.
 * - null: neither, so no tab.
 *
 * Signed-in sites live only in this tab, so wherever task browsers are kept
 * the tab is offered.
 */
export type SecretsTabPage = "secrets" | "update-there" | "sites-only";

export function secretsTabOf(facts: {
  /** `inf:secrets:shown`, which a window on an older first mate answers true by itself. */
  protectedStorage: boolean;
  /** The first mate's computer keeps task browsers (`inf:browser:sign-ins`' `available`). */
  sitesKept: boolean;
  thisMac: ThisMac | null;
}): SecretsTabPage | null {
  if (facts.protectedStorage)
    return isView(facts.thisMac) && facts.thisMac.secretsNeedUpdateThere
      ? "update-there"
      : "secrets";
  return facts.sitesKept ? "sites-only" : null;
}

/**
 * Whether this window offers Settings → Secrets, and what for: `shown` and
 * `crewOff` as `inf:secrets:shown` answers them, and `sitesOnly` where it
 * keeps no protected storage but keeps task browsers. The sign-ins are read
 * only when protected storage is absent: with it, the tab is offered anyway
 * and the section draws itself only where task browsers are kept.
 */
export async function readSecretsOffer(round = new ReadRound()): Promise<{
  shown: boolean;
  crewOff: boolean;
  sitesOnly: boolean;
  restartLock?: RestartLock;
}> {
  const shownHere = () => window.infinitary.secrets.shown();
  const { shown, crewOff, restartLock } = await round.ask("inf:secrets:shown", [], shownHere);
  if (shown)
    return {
      shown,
      crewOff: crewOff ?? false,
      sitesOnly: false,
      ...(restartLock ? { restartLock } : {}),
    };
  const sites = await Promise.resolve()
    .then(() => round.ask("inf:browser:sign-ins", [], () => window.infinitary.browser.signIns()))
    .catch(() => null);
  return { shown, crewOff: false, sitesOnly: sites?.available === true };
}
