import { homeHearsWhileReading } from "@shared/contractFeatures";
import type { ThisMac } from "@shared/devices";
import { homeTakes } from "@shared/homeTakes";
import type { DoorContact, DoorWelcome } from "./doorLink";

type ViewMac = Extract<ThisMac, { role: "view" }>;

/**
 * What a computer's window may say of its home that a browser's never does,
 * and why (docs/browser-door.md, "What stays with the app"). A field of a
 * view's `ThisMac` is either said by `browserThisMac` or named here, so a
 * feature added to computers later is not hidden in a browser unnoticed.
 */
export const BROWSER_NEVER_SAYS = {
  homeResets:
    "Reset asks the pressing computer's own system confirmation, which a page cannot show.",
  adminSteps: "The app runs an administrator step over the computer's own SSH.",
  moveFromView: "Moving the first mate is confirmed and carried out by the desktop program.",
  windowDictation: "A browser has no dictation.",
  replaying: "The page takes a welcome's missed pushes as they come and shows no catching up line.",
  runsWork: "A browser runs no work.",
  workSetup: "A browser runs no work.",
  carriedOn: "A browser runs no work.",
  takesWork: "A browser runs no work.",
  takeOver: "A browser keeps no copy of the record.",
  steppedDown: "A browser was never the first mate's home.",
  twoHomes: "A browser knows its home by the door's address, not by a home number.",
  reachesAnother: "A page reaches only the address it was opened at.",
  needsUpdateThere: "The home serves the page, so the page is never newer than its home.",
  browserNeedsUpdateThere: "The home serves the page, so the page is never newer than its home.",
  returnsNeedUpdateThere: "The home serves the page, so the page is never newer than its home.",
  devicesNeedUpdateThere: "The home serves the page, so the page is never newer than its home.",
  secretsNeedUpdateThere: "The home serves the page, so the page is never newer than its home.",
  communityNeedsUpdateThere: "The home serves the page, so the page is never newer than its home.",
  communityTabsNeedUpdateThere:
    "The home serves the page, so the page is never newer than its home.",
} as const satisfies Partial<Record<keyof ViewMac, string>>;

export type BrowserStanding = {
  browserId: string;
  host: string;
  hostname: string;
  contact: DoorContact;
  welcome: DoorWelcome | null;
  controlOff: boolean;
  heardAt: number | null;
  caughtUp: number;
  linkBack: number;
  /** The sign-in there whose return is pasted in Settings, since a page cannot listen for it. */
  signIn: string | null;
};

/** The first mate's computer as the browser's window reads it, as `viewBackend.ts` says it on a computer. */
export function browserThisMac(at: BrowserStanding): ViewMac {
  const { welcome } = at;
  const version = welcome?.version ?? null;
  const changes = welcome?.changes ?? null;
  const reads = welcome?.access === "read";
  const said: ViewMac = {
    role: "view",
    deviceId: at.browserId,
    name: welcome?.name ?? at.hostname,
    address: at.host,
    joinedAt: 0,
    contact: at.contact,
    ...(at.controlOff ? { controlOff: true } : {}),
    readOnly: reads ? "newer-there" : null,
    ...(reads && homeHearsWhileReading(version ?? undefined, changes)
      ? { messagesWhileReading: true }
      : {}),
    ...homeTakes(version, changes),
    heardAt: at.heardAt,
    caughtUp: at.caughtUp,
    ...(at.signIn ? { signInReturn: { id: at.signIn, caught: false } } : {}),
    ...(at.linkBack > 0 ? { linkBack: at.linkBack } : {}),
  };
  return Object.fromEntries(
    Object.entries(said).filter(([field]) => !(field in BROWSER_NEVER_SAYS)),
  ) as ViewMac;
}
