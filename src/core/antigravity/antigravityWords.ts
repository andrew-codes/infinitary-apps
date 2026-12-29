import { antigravityMissingText } from "@shared/antigravity";
import * as m from "@shared/i18n/messages.generated";

/**
 * The oldest program served: 1.5.0 added `agy acp`, and 1.5.1 fixed a
 * cancelled prompt also stopping the next one and updates arriving after a
 * prompt's answer (the program's changelog).
 */
export const AGY_OLDEST_SERVED = [1, 5, 1] as const;

/** What a failed or refused session says, read when said so it speaks the current language. */
export const ANTIGRAVITY_WORDS = {
  get missing() {
    return antigravityMissingText();
  },
  get old() {
    return m.accountsAntigravityTooOld({
      here: m.placeThisComputer(),
      version: AGY_OLDEST_SERVED.join("."),
    });
  },
  get noTools() {
    return m.accountsAntigravityNoTools({ here: m.placeThisComputer() });
  },
  get signedOut() {
    return m.accountsAntigravitySignedOut({ here: m.placeThisComputer() });
  },
  get spent() {
    return m.accountsAntigravitySpent();
  },
  get ended() {
    return m.accountsAntigravityEnded();
  },
  get busy() {
    return m.accountsAntigravityBusy();
  },
  get noOneShot() {
    return m.accountsAntigravityNoOneShot();
  },
  get repositorySkillsOff() {
    return m.accountsAntigravityRepositorySkillsOff({ here: m.placeThisComputer() });
  },
  get stopped() {
    return m.accountsAntigravityStopped();
  },
  get noReader() {
    return m.accountsAntigravityNoReader();
  },
  overBudget(tools: readonly string[]) {
    return m.accountsAntigravityToolsOverBudget({ tools: tools.join(", ") });
  },
  toolCut(tool: string) {
    return m.accountsAntigravityToolCut({ here: m.placeThisComputer(), tool });
  },
};
