import { type Said, said } from "@shared/i18n/said";
import { providerLabel } from "@shared/modelSlots";
import { CREW_NEAR_FLOOR_PERCENT } from "@shared/quotaSignals";
import type { SettingsStore } from "../storage/settingsStore";

/** One crew pick as bound on a computer, as `PreferredSwitches` reads it. */
export type CrewPick = {
  providerId: string;
  model: string;
  /** The account set to Prefer for crew work there, whether or not this pick used it. */
  preferred?: string;
  /** Whether an account reads nearly spent or spent for a model now; undefined with no reading. */
  nearlySpent: (accountId: string, model: string) => boolean | undefined;
  /** The names of the preferred account this pick passed over and of the one it took. */
  passedOver?: { from: string; to: string };
};

/**
 * Says in Activity when crew work starts passing over a nearly spent
 * preferred account (docs/quota.md, "Which account serves"): once as the
 * switch starts, not per task, and not again after a restart. The switch
 * stands until a crew pick finds another account preferred, or reads the
 * account above the floor for the model that started it: an account's
 * models can have limits of their own, so a pick of another model that still
 * has room does not end it.
 */
export class PreferredSwitches {
  constructor(
    private readonly options: {
      settings: Pick<SettingsStore, "getPreferredSwitches" | "setPreferredSwitches">;
      /** A computer that runs work, by its shown name; undefined for the home, which a line leaves unnamed. */
      computerName: (deviceId: string | null) => string | undefined;
      say: (line: Said) => void;
    },
  ) {}

  heard(deviceId: string | null, pick: CrewPick): void {
    const { settings } = this.options;
    const key = `${pick.providerId}@${deviceId ?? ""}`;
    const { [key]: saved, ...others } = settings.getPreferredSwitches();
    const stands =
      saved !== undefined &&
      saved.accountId === pick.preferred &&
      pick.nearlySpent(saved.accountId, saved.model) !== false;
    if (stands) return;
    if (!pick.passedOver || !pick.preferred) {
      if (saved) settings.setPreferredSwitches(others);
      return;
    }
    settings.setPreferredSwitches({
      ...others,
      [key]: { accountId: pick.preferred, model: pick.model },
    });
    const words = {
      ...pick.passedOver,
      provider: providerLabel(pick.providerId),
      floor: String(CREW_NEAR_FLOOR_PERCENT),
    };
    const computer = this.options.computerName(deviceId);
    this.options.say(
      computer
        ? said("crewmatePreferredPassedOverThere", { ...words, computer })
        : said("crewmatePreferredPassedOver", words),
    );
  }
}
