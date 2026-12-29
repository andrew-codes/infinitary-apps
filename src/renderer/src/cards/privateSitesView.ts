import { useEffect } from "react";
import { create } from "zustand";
import { type ReadRound, windowReads } from "../plugins/reads/oneTime";

/**
 * The captain's Private sites list (docs/task-browser.md, "Private sites"), read from the home when a window first
 * needs it, again on each welcome, and kept current by `inf:browser:private-sites`: a card's body, its thread and a record's links open plain
 * http to a name it covers (src/shared/linkify.ts). Until the window has read it, and where the home keeps no task
 * browsers, the list is empty, so plain http opens only to loopback names.
 */
const usePrivateSitesStore = create<{ sites: readonly string[] }>(() => ({ sites: [] }));

let following = false;

function read(round?: ReadRound): Promise<void> {
  const ask = () => window.infinitary.browser.privateSites();
  const answer = round ? round.ask("inf:browser:private-sites", [], ask) : ask();
  return answer.then(
    (view) => usePrivateSitesStore.setState({ sites: view.sites }),
    // A failed read keeps the list it had; the next welcome reads it again.
    () => undefined,
  );
}

// The push carries every change; a welcome reads the list again, since a push
// sent while the window was out of reach never arrived.
function follow(): void {
  if (following) return;
  try {
    window.infinitary.browser.onPrivateSites((view) =>
      usePrivateSitesStore.setState({ sites: view.sites }),
    );
  } catch {
    // A window without the preload's browser API (a renderer test) holds no list.
    return;
  }
  following = true;
  windowReads.follow((round) => read(round));
  void read();
}

export function usePrivateSites(): readonly string[] {
  useEffect(follow, []);
  return usePrivateSitesStore((s) => s.sites);
}

/** The list as this window holds it now, for a press handler that reads it once. */
export function privateSitesNow(): readonly string[] {
  follow();
  return usePrivateSitesStore.getState().sites;
}
