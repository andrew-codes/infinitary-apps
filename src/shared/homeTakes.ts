import { CARD_DRAFTS } from "./cardDrafts";
import { homeTakesChoiceAttachments } from "./choiceCarried";
import { hasSince16, homeAnswersUpdate, readsSeenUpdate } from "./contractFeatures";
import type { ThisMac } from "./devices";
import { HOME_UPDATE_CHECKS } from "./homeUpdate";
import { REVIEW_MODEL_MENU } from "./reviewModels";

type ViewMac = Extract<ThisMac, { role: "view" }>;

/** The facts a home gives by listing one change, and that change's name (src/shared/contract-changes/). */
export const HOME_TAKES_BY_NAME = {
  moveFromView: "move-from-a-view",
  homeResets: "home-reset",
  homeSettings: "home-settings",
  sharesListings: "share-listings",
  adminSteps: "admin-steps",
  pictureSets: "message-picture-sets",
  anyFiles: "message-any-files",
  panelSettings: "panel-settings-from-a-view",
  windowDictation: "window-dictation",
  fileReferences: "message-file-references",
  signInAttempts: "integration-sign-in-attempts",
  mcpOwnApps: "mcp-own-app",
  xIntegration: "x-integration",
  homeUsageTaskSort: "usage-task-sort",
} as const satisfies Partial<Record<keyof ViewMac, string>>;

/** What a view's cards ask of the first mate there, as `ThisMac` carries it (docs/view.md, "What the cards there read"). */
export type HomeCardReads = Pick<
  ViewMac,
  | "cardAnnotations"
  | "notePlaces"
  | "choiceAttachments"
  | "crewmateFiles"
  | "seenUpdates"
  | "cardDrafts"
  | "reviewModelMenu"
>;

export type HomeTakes = HomeCardReads &
  Pick<ViewMac, keyof typeof HOME_TAKES_BY_NAME | "homeUpdates" | "homeUpdateChecks">;

/**
 * The card requests the first mate there takes, read from its latest welcome:
 * a home that comes back may be another version, so these are read again from
 * each welcome and a window asks its home nothing to learn them. Before any
 * welcome the home takes none of them.
 */
export function homeCardReads(
  version: string | null,
  changes: readonly string[] | null,
): HomeCardReads {
  const lists = (name: string) => changes?.includes(name) ?? false;
  return {
    ...(hasSince16(version, changes, "card-annotations") ? { cardAnnotations: true } : {}),
    ...(lists("card-note-places") ? { notePlaces: true } : {}),
    ...(homeTakesChoiceAttachments(true, changes) ? { choiceAttachments: true } : {}),
    ...(lists("crewmate-tab-files") ? { crewmateFiles: true } : {}),
    ...(readsSeenUpdate(version ?? undefined, changes ?? undefined) ? { seenUpdates: true } : {}),
    ...(lists(CARD_DRAFTS) ? { cardDrafts: true } : {}),
    ...(lists(REVIEW_MODEL_MENU) ? { reviewModelMenu: true } : {}),
  };
}

/**
 * Everything the first mate there takes from a view, as `ThisMac` carries it,
 * for a computer that controls it (`viewBackend.ts`) and a paired browser's
 * page (`src/web/thisMac.ts`) alike. The names are written here, not made by
 * `contractChange`, since that reads the contract's folder from disk and a
 * browser has none; the test holds each to a real change.
 */
export function homeTakes(version: string | null, changes: readonly string[] | null): HomeTakes {
  const named = Object.entries(HOME_TAKES_BY_NAME).filter(([, name]) => changes?.includes(name));
  return {
    ...(homeAnswersUpdate(version, changes) ? { homeUpdates: true } : {}),
    ...(homeAnswersUpdate(version, changes, HOME_UPDATE_CHECKS) ? { homeUpdateChecks: true } : {}),
    ...(Object.fromEntries(named.map(([fact]) => [fact, true])) as HomeTakes),
    ...homeCardReads(version, changes),
  };
}
