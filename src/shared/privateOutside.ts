import * as m from "@shared/i18n/messages.generated";
import { type OnScreenKind, onScreenDetails } from "./privateDetails";

/** The words that stand in for a hidden detail where the system draws the text (docs/private-details.md). */
function standIn(kind: OnScreenKind): string {
  if (kind === "email") return m.privateDetailsOutsideEmail();
  if (kind === "address") return m.privateDetailsOutsideAddress();
  return m.privateDetailsOutsideKey();
}

/**
 * `text` with every detail the screen hides (`onScreenDetails`) swapped for words saying what it was, for words the
 * system draws outside the window, such as a notification or a Touch ID reason, where no bar can cover them. The
 * other words stay as they are.
 */
export function withoutPrivateDetails(text: string): string {
  const found = onScreenDetails(text);
  if (found.length === 0) return text;
  let out = "";
  let at = 0;
  for (const detail of found) {
    out += text.slice(at, detail.start) + standIn(detail.kind);
    at = detail.end;
  }
  return out + text.slice(at);
}
