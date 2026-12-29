import type { ActionName, ActionTier } from "@shared/actions";
import { firstSentence } from "../axi/appToolCommands";

/** What `app_state` answers of one action, whole. */
export type ActionReading = {
  action: ActionName;
  area: string;
  tier: ActionTier;
  line: string;
  firstmateAllowed: boolean;
  allowedNow: boolean;
  window?: true;
  current: unknown;
};

/**
 * The longest current value an area's line shows. A read of an area is mostly made to find an id,
 * such as an automation rule's, before the read or change that needs it, so a list of names and ids
 * stays on its line; the lists that made an area 70,000 to 200,000 characters are past this.
 */
export const LINE_VALUE_MAX = 4_000;

/**
 * The shortest value a later line gives as the name of the action that shows it. Pointing costs the
 * reader a lookup, and settings with nothing in common share a short one, such as a switch that is on.
 */
const SAME_VALUE_MIN = 200;

/**
 * An area's actions, a line for each: its name, who may act, the first sentence of its words and its
 * current value. A value past `LINE_VALUE_MAX` gives its length, and one of at least
 * `SAME_VALUE_MIN` that an earlier line shows gives that action's name. `actionFlag` is how the reader's call names one action, read whole.
 */
export function actionLines(
  area: string,
  readings: readonly ActionReading[],
  actionFlag: string,
): string {
  const shownBy = new Map<string, ActionName>();
  const now = ({ action, current }: ActionReading): string => {
    const value = JSON.stringify(current) ?? "null";
    if (value === "{}" || value === "null") return "";
    const earlier = value.length < SAME_VALUE_MIN ? undefined : shownBy.get(value);
    // i18n-exempt: served to the first mate, a model, never shown
    if (earlier) return ` Now: as ${earlier}.`;
    // i18n-exempt: served to the first mate, a model, never shown
    if (value.length > LINE_VALUE_MAX) return ` Now: ${value.length} characters, on its page.`;
    shownBy.set(value, action);
    // i18n-exempt: served to the first mate, a model, never shown
    return ` Now: ${value}`;
  };
  const lines = readings.map((reading) => {
    const { action, tier, line, firstmateAllowed, allowedNow, window } = reading;
    // i18n-exempt: served to the first mate, a model, never shown
    const may = allowedNow ? "allowed now" : firstmateAllowed ? "not allowed now" : "captain only";
    const first = firstSentence(line);
    // i18n-exempt: served to the first mate, a model, never shown
    const said = first === line.trim() ? first : `${first} (more on its page)`;
    // i18n-exempt: served to the first mate, a model, never shown
    return `- ${action} (${tier}, ${may}${window ? ", a window's own" : ""}): ${said}${now(reading)}`;
  });
  // i18n-exempt: served to the first mate, a model, never shown
  return [
    `${area}: ${readings.length} actions, a line for each. ${actionFlag} <name> answers one whole: every word, its value format and its current value.`,
    ...lines,
  ].join("\n");
}
