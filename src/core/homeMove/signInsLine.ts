import type { HomeMoveGap, SignInsMissing } from "@shared/homeMove";
import type { OutgoingHost } from "./outgoing";
import { forgeAccountId } from "./signInAgain";
import { HOME_MOVE_WORDS } from "./words";

/**
 * The subscriptions the first mate could run on at a move's destination,
 * when the destination holds none of them: the first mate stops answering
 * there until one is signed in. A first mate on a chosen model runs only on
 * that model's provider; one that has not chosen runs on any subscription
 * the computer holds. A destination that has not said what it holds
 * (`held` undefined) is no ground for the warning.
 */
export function firstMateStops(
  lacking: readonly { id: string; name: string }[],
  chosen: string | null | undefined,
  held: readonly string[] | undefined,
): string[] {
  if (!held) return [];
  if (chosen) return lacking.filter((provider) => provider.id === chosen).map((p) => p.name);
  return held.length ? [] : lacking.map((provider) => provider.name);
}

/**
 * The Ready list's note on sign-ins: each subscription and host where
 * projects live this home is signed in to that the destination does not
 * hold itself, since the move copies none and the first mate arriving there
 * takes over those it holds. It shows in `--warn` when the first mate would
 * stop answering there (`firstMateStops`). `missing` is what the window may
 * start there, only from a destination that said what it holds.
 */
export async function signInsLine(
  host: Pick<OutgoingHost, "providers" | "forges" | "signInsThere" | "firstMateProvider">,
  deviceId: string,
  name: string,
): Promise<{ gaps: HomeMoveGap[]; missing?: SignInsMissing }> {
  const there = await host.signInsThere?.(deviceId).catch(() => null);
  const lacking = {
    providers: host.providers().filter((p) => !there?.providers.includes(p.id)),
    forges: host
      .forges()
      .filter((f) => !there?.forges.includes(forgeAccountId(f.host, f.user)))
      .map((f) => ({ host: f.host, name: f.name.slice(0, 64) })),
  };
  const signIns = [...lacking.providers, ...lacking.forges].map((held) => held.name);
  if (!signIns.length) return { gaps: [] };
  const again = HOME_MOVE_WORDS.signInAgain(name, signIns);
  const stops = firstMateStops(lacking.providers, host.firstMateProvider?.(), there?.providers);
  const gap: HomeMoveGap = stops.length
    ? {
        id: "sign-ins",
        level: "notes",
        tone: "warn",
        text: `${again} ${HOME_MOVE_WORDS.firstMateStops(name, stops)}`,
      }
    : { id: "sign-ins", level: "notes", text: again };
  return { gaps: [gap], ...(there ? { missing: lacking } : {}) };
}
