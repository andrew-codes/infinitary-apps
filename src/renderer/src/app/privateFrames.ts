import type { FramePrivacy } from "@shared/plugins/bridge";
import type { OnScreenKind } from "@shared/privateDetails";
import { useMemo, useSyncExternalStore } from "react";
import { privateAnyShown, privateHiddenCount, subscribePrivate } from "./privateOnScreen";
import { PRIVATE_WORDS } from "./privateWords";
import { useShellStore } from "./store";

const KINDS: readonly OnScreenKind[] = ["email", "address", "key"];

function byKind(words: (kind: OnScreenKind) => string): Record<OnScreenKind, string> {
  return Object.fromEntries(KINDS.map((kind) => [kind, words(kind)])) as Record<
    OnScreenKind,
    string
  >;
}

/** The window's choice on personal details as a card's page or a panel hears it (`FRAME_PRIVATE_SCRIPT`). */
export function framePrivacy(): FramePrivacy {
  return {
    hide: !useShellStore.getState().privateDetailsShown,
    hidden: privateHiddenCount(),
    shown: privateAnyShown(),
    words: { point: byKind(PRIVATE_WORDS.point), focus: byKind(PRIVATE_WORDS.focus) },
  };
}

/** `framePrivacy`, again whenever the choice, the window's language, Esc's count or whether a detail is shown changes. */
export function useFramePrivacy(): FramePrivacy {
  const shown = useShellStore((s) => s.privateDetailsShown);
  const language = useShellStore((s) => s.language);
  const hidden = useSyncExternalStore(subscribePrivate, privateHiddenCount, privateHiddenCount);
  const anyShown = useSyncExternalStore(subscribePrivate, privateAnyShown, privateAnyShown);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the words are read in the window's language
  return useMemo(framePrivacy, [shown, language, hidden, anyShown]);
}
