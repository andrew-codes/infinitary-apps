import { type OnScreenKind, onScreenDetails } from "@shared/privateDetails";
import { useSyncExternalStore } from "react";
import { useRestLabel } from "../design/core/restLabel";
import { privateHidden, privateVersion, revealPrivate, subscribePrivate } from "./privateOnScreen";
import { PRIVATE_WORDS } from "./privateWords";

/**
 * Stand-ins for hidden details where they must be told apart (docs/private-details.md, "Stand-ins"): two account
 * rows named by their emails would read as two equal bars, so each reads Email 1, Email 2. A detail keeps its number
 * for the window's whole run, in the order the window first drew it.
 */
const numbers = new Map<string, number>();
const counts: Record<OnScreenKind, number> = { email: 0, address: 0, key: 0 };

function numberOf(kind: OnScreenKind, words: string): number {
  const known = numbers.get(words);
  if (known !== undefined) return known;
  counts[kind] += 1;
  numbers.set(words, counts[kind]);
  return counts[kind];
}

/** `text` with each hidden detail as its stand-in: a native list's option, which no bar can cover. */
export function withStandIns(text: string): string {
  let out = "";
  let at = 0;
  for (const detail of onScreenDetails(text)) {
    if (!privateHidden(detail.text)) continue;
    out +=
      text.slice(at, detail.start) +
      PRIVATE_WORDS.standIn(detail.kind, numberOf(detail.kind, detail.text));
    at = detail.end;
  }
  return out + text.slice(at);
}

/** Redraws as hidden details show or hide. */
export function usePrivateVersion(): number {
  return useSyncExternalStore(subscribePrivate, privateVersion, privateVersion);
}

/**
 * `text` drawn with stand-ins for its hidden details. Pointing says what it hides and a click shows it, as on a bar;
 * screen readers read the real words, and so does Enter on the control holding them (`privateOnScreen.ts`).
 */
export function PrivateText({ text }: { text: string }) {
  usePrivateVersion();
  const hidden = onScreenDetails(text).filter((detail) => privateHidden(detail.text));
  const first = hidden[0];
  const rest = useRestLabel(first ? PRIVATE_WORDS.point(first.kind) : undefined, { fact: true });
  if (!first) return <>{text}</>;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: a click shows the words as on a bar; the keyboard shows them with Enter on the control holding them (privateOnScreen.ts).
    // biome-ignore lint/a11y/useKeyWithClickEvents: Enter on the control holding the stand-in shows its words (privateOnScreen.ts).
    <span
      data-inf-private-stand-in=""
      {...rest}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        revealPrivate(hidden.map((detail) => detail.text));
      }}
    >
      <span aria-hidden="true">{withStandIns(text)}</span>
      <span className="inf-private-real" data-inf-private-real="">
        {text}
      </span>
    </span>
  );
}
