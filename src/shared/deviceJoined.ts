import type { DeviceAbility } from "./deviceAbilities";
import { PLACE_SAID } from "./deviceNames";
import { type DeviceKind, deviceLabelSaid, type FoundTools, userDisplayName } from "./devices";
import { englishOf, type Said, said, wordSaid } from "./i18n/said.ts";

/**
 * The feed's line for a computer that joined with one switch alone, its
 * link's add form having turned the other off (docs/devices.md, "Choosing
 * what it can do"), in the catalog's words.
 */
export function deviceJoinedOnlySaid(joined: {
  name: string;
  can: DeviceAbility;
  reachedOn?: "local" | "private" | undefined;
}): Said {
  // Whole sentences per way, since a computer that controls this one renames only a
  // top-level place blank (`placesAs`).
  const { name } = joined;
  const computer = PLACE_SAID.this;
  if (joined.can === "work")
    return joined.reachedOn === "private"
      ? said("feedComputerJoinedWorkOnlyPrivate", { name, computer })
      : joined.reachedOn === "local"
        ? said("feedComputerJoinedWorkOnlyLocal", { name, computer })
        : said("feedComputerJoinedWorkOnly", { name });
  return joined.reachedOn === "private"
    ? said("feedComputerJoinedControlOnlyPrivate", { name, computer })
    : joined.reachedOn === "local"
      ? said("feedComputerJoinedControlOnlyLocal", { name, computer })
      : said("feedComputerJoinedControlOnly", { name, computer });
}

/** Each joined line's message, by the way it reached this computer: none said, this network, or the private one. */
const JOINED = {
  foundAgainView: {
    none: "feedComputerFoundAgainView",
    local: "feedComputerFoundAgainViewLocal",
    private: "feedComputerFoundAgainViewPrivate",
  },
  foundAgain: {
    none: "feedComputerFoundAgain",
    local: "feedComputerFoundAgainLocal",
    private: "feedComputerFoundAgainPrivate",
  },
  view: {
    none: "feedComputerJoinedView",
    local: "feedComputerJoinedViewLocal",
    private: "feedComputerJoinedViewPrivate",
  },
  mac: {
    none: "feedComputerJoinedMac",
    local: "feedComputerJoinedMacLocal",
    private: "feedComputerJoinedMacPrivate",
  },
  devices: {
    none: "feedComputerJoinedDevices",
    local: "feedComputerJoinedDevicesLocal",
    private: "feedComputerJoinedDevicesPrivate",
  },
  hasGitClaude: {
    none: "feedComputerJoinedHasGitClaude",
    local: "feedComputerJoinedHasGitClaudeLocal",
    private: "feedComputerJoinedHasGitClaudePrivate",
  },
  hasGit: {
    none: "feedComputerJoinedHasGit",
    local: "feedComputerJoinedHasGitLocal",
    private: "feedComputerJoinedHasGitPrivate",
  },
  hasClaude: {
    none: "feedComputerJoinedHasClaude",
    local: "feedComputerJoinedHasClaudeLocal",
    private: "feedComputerJoinedHasClaudePrivate",
  },
  hasNothing: {
    none: "feedComputerJoinedHasNothing",
    local: "feedComputerJoinedHasNothingLocal",
    private: "feedComputerJoinedHasNothingPrivate",
  },
} as const;

/** What a computer that runs work has, after it joined (design skill `components/devices/DevicesTab`). */
function foundKind(found: FoundTools): "hasGitClaude" | "hasGit" | "hasClaude" | "hasNothing" {
  if (found.git && found.claudeCode) return "hasGitClaude";
  if (found.git) return "hasGit";
  if (found.claudeCode) return "hasClaude";
  return "hasNothing";
}

/**
 * What the home says once a device joined, as a saved fact: the feed line,
 * and the words Settings -> Devices' panel turns to. A Mac that joined at
 * Firstmate's first launch there says what it can do; one a command or its
 * address set up what it has there; another user on this Mac that it is set
 * up to run work only. One already on the list that used the link to find
 * this Mac again says only that. Each way it reached this computer is a
 * whole sentence of its own message, since a computer that controls this one
 * renames only a top-level place blank (`placesAs`).
 */
export function deviceJoinedSaid(joined: {
  name: string;
  kind: DeviceKind;
  user?: string | undefined;
  onThisMac?: boolean | undefined;
  found?: FoundTools | undefined;
  again?: boolean | undefined;
  reachedOn?: "local" | "private" | undefined;
  can?: DeviceAbility | undefined;
}): Said {
  if (joined.can && !joined.again) return deviceJoinedOnlySaid({ ...joined, can: joined.can });
  const way = joined.reachedOn ?? "none";
  const { name } = joined;
  const computer = PLACE_SAID.this;
  const device = deviceLabelSaid(joined);
  // A view finds this computer again as a view: it never runs work.
  if (joined.again && joined.kind === "view")
    return said(JOINED.foundAgainView[way], { device, computer });
  if (joined.again) return said(JOINED.foundAgain[way], { device, computer });
  if (joined.kind === "view") return said(JOINED.view[way], { name, computer });
  if (joined.kind === "mac" && !joined.found) return said(JOINED.mac[way], { name, computer });
  if (joined.onThisMac && joined.user)
    return said("feedComputerJoinedRunningAs", { user: userDisplayName(joined.user) });
  const lines = joined.found ? JOINED[foundKind(joined.found)] : JOINED.devices;
  return joined.reachedOn
    ? said(lines[joined.reachedOn], { name, computer })
    : said(lines.none, { name });
}

/** `deviceJoinedSaid` in the language the process speaks. */
export function deviceJoinedLine(joined: Parameters<typeof deviceJoinedSaid>[0]): string {
  const fact = deviceJoinedSaid(joined);
  return wordSaid(fact) ?? englishOf(fact);
}
