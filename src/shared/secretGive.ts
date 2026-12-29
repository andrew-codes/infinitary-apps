import { formatList } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";

/**
 * The opening tags of two parts of the card's fine print, as its body holds
 * them (docs/secrets.md, "Handing a kept secret to a connection"): what Allow
 * asks for, and, hidden, where to press it. A window from before the give's
 * Allow draws no such button, so its home swaps the two
 * (`withoutUnreadActions`). Whole tags, so no escaped word an agent wrote can
 * match one.
 */
export const SECRET_GIVE_ASKS_SHOWN = "<span data-secret-give-asks>";
export const SECRET_GIVE_ASKS_HIDDEN = "<span data-secret-give-asks hidden>";
export const SECRET_GIVE_NO_ALLOW_HIDDEN = "<span data-secret-give-no-allow hidden>";
export const SECRET_GIVE_NO_ALLOW_SHOWN = "<span data-secret-give-no-allow>";

/** The words of handing a kept secret to a connection (docs/secrets.md, "Handing a kept secret to a connection"). */
export const SECRET_GIVE_WORDS = {
  title: (name: string, connection: string) => m.secretsGiveTitle({ name, connection }),
  get connection() {
    return m.secretsGiveConnection();
  },
  /** Beside a connection that is not there yet. */
  get added() {
    return m.secretsGiveAdded();
  },
  get arrivesAs() {
    return m.secretsGiveArrivesAs();
  },
  get replaces() {
    return m.secretsGiveReplaces();
  },
  replacesValue: (variable: string) => m.secretsGiveReplacesValue({ variable }),
  get used() {
    return m.secretsGiveUsed();
  },
  get usedValue() {
    return m.secretsGiveUsedValue();
  },
  get stays() {
    return m.secretsGiveStays();
  },
  /** What gets the key, on a give to a key field rather than a program. */
  get goesTo() {
    return m.secretsGiveGoesTo();
  },
  /** The key field's own name, such as a header's. */
  get setTo() {
    return m.secretsGiveSetTo();
  },
  get sentTo() {
    return m.secretsGiveSentTo();
  },
  placeReplacesValue: (field: string) => m.secretsGivePlaceReplacesValue({ field }),
  get placeUsedValue() {
    return m.secretsGivePlaceUsedValue();
  },
  get placeKeep() {
    return m.secretsGivePlaceKeep();
  },
  /** What the press keeps, one line each; none when nothing is allowed for good on the connection. */
  staysLines: (keeps: {
    readonly actions: readonly string[];
    readonly groups: readonly string[];
    readonly events: readonly string[];
  }): string[] => [
    ...(keeps.actions.length
      ? [m.secretsGiveStaysActions({ actions: formatList(keeps.actions) })]
      : []),
    ...(keeps.groups.includes("reads") ? [m.secretsGiveStaysReads()] : []),
    ...(keeps.groups.includes("changes") ? [m.secretsGiveStaysChanges()] : []),
    ...(keeps.events.length ? [m.secretsGiveStaysEvents({ rules: formatList(keeps.events) })] : []),
  ],
  get allow() {
    return m.secretsGiveAllow();
  },
  get keep() {
    return m.secretsGiveKeep();
  },
  /** What the press asks for where the computer confirms: once, since later starts ask nothing. */
  get asksHere() {
    return m.secretsGiveAsksHere();
  },
  /** For a window from before this Allow: where to press it, by whether the first mate's computer can confirm. */
  noAllow: (confirmsHere: boolean) =>
    confirmsHere ? m.secretsGiveNoAllow() : m.secretsGiveNoAllowUpdate(),
  /** The system's own confirmation, worded for a program and a service alike, since a phone holds one, which names what the one Allow covers. */
  get confirm() {
    return m.secretsGiveConfirm();
  },
  failed: (name: string, connection: string) => m.secretsGiveFailed({ name, connection }),
  /** Said once a replaced secret is saved: which connections got it, then which kept the earlier value. */
  saved: (updated: readonly string[], held: readonly string[], saved: string): string =>
    [
      updated.length ? m.secretsGiveSavedUpdated({ connections: formatList(updated) }) : saved,
      ...(held.length ? [m.secretsGiveSavedHeld({ connections: formatList(held) })] : []),
    ].join(" "),
  forgetHolds: (connections: readonly string[]) =>
    m.secretsGiveForgetHolds({ connections: formatList(connections) }),
};
