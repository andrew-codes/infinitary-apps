import type { SecretKind } from "@shared/hiddenSecrets";
import * as m from "@shared/i18n/messages.generated";
import type { OnScreenKind } from "@shared/privateDetails";
import { thisDesktop } from "../design/core/desktop";

/** Enter as its cap reads: Return on a Mac, Enter elsewhere. */
const enterCap = () => (thisDesktop().mac ? "↩" : "Enter");

/** The words for details hidden on screen (`privateOnScreen.ts`, docs/private-details.md). */
export const PRIVATE_WORDS = {
  /** What pointing at a bar says: what it hides, and that a click shows it. */
  point(kind: OnScreenKind): string {
    if (kind === "email") return m.privateDetailsPointEmail();
    if (kind === "address") return m.privateDetailsPointAddress();
    return m.privateDetailsPointKey();
  },
  /** What the keyboard's focus on a control holding a hidden detail says. */
  focus(kind: OnScreenKind): string {
    const key = enterCap();
    if (kind === "email") return m.privateDetailsFocusEmail({ key });
    if (kind === "address") return m.privateDetailsFocusAddress({ key });
    return m.privateDetailsFocusKey({ key });
  },
  /** The same for a secret hidden in a crewmate's words (`SecretText`), a key in a known format named as one. */
  secretPoint(kind: SecretKind): string {
    return kind === "key" ? m.privateDetailsPointKey() : m.privateDetailsPointSecret();
  },
  secretFocus(kind: SecretKind): string {
    return kind === "key"
      ? PRIVATE_WORDS.focus("key")
      : m.privateDetailsFocusSecret({ key: enterCap() });
  },
  /** What a bar says once its value is no longer kept. */
  secretGone: () => m.privateDetailsSecretGone(),
  /** The stand-in drawn for the `n`th detail of its kind, where hidden details must be told apart. */
  standIn(kind: OnScreenKind, n: number): string {
    const number = String(n);
    if (kind === "email") return m.privateDetailsStandInEmail({ number });
    if (kind === "address") return m.privateDetailsStandInAddress({ number });
    return m.privateDetailsStandInKey({ number });
  },
} as const;
