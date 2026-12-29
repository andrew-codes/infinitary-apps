import { useEffect, useSyncExternalStore } from "react";
import { useShellStore } from "../app/store";

/**
 * Which of Settings, Community's tabs shows (docs/personal-panels.md, "In
 * Community"): Find first, then the one last used, until the window closes.
 */

export const COMMUNITY_TABS = ["find", "added", "mine", "links"] as const;
export type CommunityTabId = (typeof COMMUNITY_TABS)[number];

let shown: CommunityTabId = "find";
const listeners = new Set<() => void>();

export function showCommunityTab(tab: CommunityTabId): void {
  if (shown === tab) return;
  shown = tab;
  for (const listener of listeners) listener();
}

/** The tab that draws a place of Community's (src/shared/settingsPlaces.ts). */
const TAB_OF: Readonly<Record<string, CommunityTabId>> = {
  "community-runbooks": "find",
  "community-panels": "find",
  "community-github": "links",
  "community-discord": "links",
  "community-x": "links",
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/**
 * The tab to draw. A landing's tab shows in the render that first reads the
 * landing: the screen looks for the landed row, and focuses it, right after,
 * and a hidden row takes no focus.
 */
export function useCommunityTab(): CommunityTabId {
  const chosen = useSyncExternalStore(subscribe, () => shown);
  const landing = useShellStore((s) => s.settingsLanding);
  const landed = landing?.section === "community" ? TAB_OF[landing.item] : undefined;
  useEffect(() => {
    if (landed) showCommunityTab(landed);
  }, [landed]);
  return landed ?? chosen;
}
