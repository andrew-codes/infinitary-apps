import {
  type FoldedInto16,
  hasSince16,
  readsEndedCards,
  readsSeenUpdate,
} from "@shared/contractFeatures";
import { isPhoneSystem } from "@shared/devices";
import {
  AMBIENT_AWAY,
  AMBIENT_MUSIC,
  AMBIENT_OWN_STYLES,
  AMBIENT_OWN_STYLES_UNCAPPED,
  AMBIENT_PAUSE,
  AMBIENT_STYLE,
  ANDROID_SYSTEM,
  BROWSER_CALLER_UNREAD,
  BROWSER_DOOR_FIREWALL,
  BROWSER_DOOR_TAILNET,
  CARD_ANSWER_SKIPPED,
  CARD_ANSWERED_BY_CREWMATE,
  CARD_APP_NOTE,
  CARD_ASKED_REPLIED,
  CARD_ENDED_BY_APP,
  CARD_FILE_KIND,
  CARD_LIVE_READS,
  CARD_NOTE_PLACES,
  CARD_VIEW,
  CARD_VOICE_PRESSES,
  type CardReads,
  COLOR_THEME,
  COMPUTER_AWAKE,
  COMPUTER_RESTARTING,
  COMPUTER_TAILNET,
  COMPUTER_UPDATING,
  COMPUTER_WORK_HOURS,
  CREW_GROUPING,
  CREW_GROUPING_NONE,
  CREW_GROUPING_NONE_UNREAD,
  CREW_LABELS,
  DEVICE_ADDS_BY_ADDRESS,
  DEVICE_SAVED_NAMES,
  DISCORD_INTEGRATION,
  DISCORD_UNREAD,
  FIRSTMATE_CARD_EFFORT,
  FORGE_ACCOUNT_ADDRESS,
  FORGE_ACCOUNTS,
  FORGE_ACCOUNTS_UNREAD,
  FORGE_COMMIT_IDENTITY,
  FSEVENTSD_AUTO_RESTART,
  FSEVENTSD_RESOURCE_READING,
  GOOGLE_ACCOUNTS,
  GOOGLE_ACCOUNTS_UNREAD,
  HOME_ADDED_ADDRESSES,
  INTEGRATION_RUNS_AT,
  INTEGRATION_USE_ON,
  INTEGRATION_USE_ON_FIELDS,
  LOAD_SCHEDULER,
  MCP_COMMAND_EDIT,
  MCP_OWN_APP_TOKEN_HOST,
  MERGE_CARD_FILES,
  OWN_COLOR_THEMES,
  PACKAGE_INSTALL_ORDER,
  PACKAGE_INSTALL_ORDER_FIELDS,
  PACKAGE_KEPT_COPY,
  PANEL_OFFERS,
  PANEL_OFFERS_UNREAD,
  PHONE_TAILSCALE,
  PLAN_STEPS_IN_BODY,
  PRIVATE_DETAILS_SHOWN,
  REMOTE_ALLOW_LIST,
  REVISION_LINK_SAID,
  SENT_FILES,
  SENT_PICTURES,
  SETTINGS_CURRENT,
  SIDE_BY_SIDE_VIEWS,
  SIGN_IN_ATTEMPTS,
  SIZES_BELOW_100,
  SMALLER_SIZES,
  SYSTEM_PACKAGE_HELLO,
  THEME_LOOKS,
  THEME_LOOKS_UNREAD,
  THREAD_LINE_SAID,
  UPDATE_LET_GO_CHANGE,
  USAGE_WRAPPED_CHOICES,
  USAGE_WRAPPED_OPENED,
  WORK_JOINS_HOME,
  WORK_UPDATE_SAVING,
  X_INTEGRATION,
} from "./cardCompatibility";
import { listsChange } from "./contractChanges";
import { DEVICE_ABILITIES_CHANGE } from "./controlOff";

/**
 * The additions major 16 folded in that a home and a view still check of
 * each other by their historical names (`hasSince16`,
 * src/shared/contractFeatures.ts): a view within its floor may be on major
 * 15, and so may the home a view on this major meets.
 */

/** One rule for every view: a home answers it every request whose reach is `views`. */
export const EVERY_VIEW_ASKS = "every-view-asks" satisfies FoldedInto16;

/** A view asks the home's computers, phones and Knowledge. */
export const DEVICES_FROM_A_VIEW = "devices-from-a-view" satisfies FoldedInto16;

/**
 * Any view asks every request of a task's browser, and the home sends its
 * pictures as `live` frames.
 */
export const BROWSER_FROM_ANY_VIEW = "browser-from-any-view" satisfies FoldedInto16;

/** A view draws the captain's panels from the home's own files. */
export const PANELS_IN_EVERY_WINDOW = "panels-in-every-window" satisfies FoldedInto16;

/**
 * Streamed reply pieces and tool starts and ends go to a view as `live`
 * frames, outside the numbering, and to a phone not at all.
 */
export const STREAMED_EVENTS_LIVE = "streamed-events-live" satisfies FoldedInto16;

/**
 * The computers' live processor and memory readings go to a view as `live`
 * frames, outside the numbering, and to a phone not at all.
 */
export const COMPUTER_READINGS_LIVE = "computer-readings-live" satisfies FoldedInto16;

/** What a view's hello says of what it reads: its contract, its system and the changes it lists. */
export type ViewHello = { protocolVersion: string; system?: string; changes?: readonly string[] };

/**
 * Whether a view has an addition major 16 folded in. A computer that speaks
 * that major has every one, and an older one within the floor has what its
 * hello lists by name. A phone has only what its hello lists, whatever it
 * speaks, because it lists what it draws.
 */
export function viewHas(hello: ViewHello, name: FoldedInto16): boolean {
  return isPhoneSystem(hello.system)
    ? (hello.changes?.includes(name) ?? false)
    : hasSince16(hello.protocolVersion, hello.changes, name);
}

/** Which card fields a view's first frame says its decoder reads. */
export function cardReadsFor(hello: ViewHello): CardReads {
  return {
    updates: isPhoneSystem(hello.system) || readsSeenUpdate(hello.protocolVersion, hello.changes),
    ended: isPhoneSystem(hello.system) || readsEndedCards(hello.protocolVersion, hello.changes),
    // An older desktop reads who ended a card as a closed set; a phone reads the line alone.
    endedByApp: isPhoneSystem(hello.system) || listsChange(hello.changes, CARD_ENDED_BY_APP),
    // A view that has typed notes draws them, a phone that lists them included; one without reads plain lines.
    annotations: viewHas(hello, "card-annotations"),
    // An older desktop reads a card strictly; a phone ignores the field and draws no Save.
    files: isPhoneSystem(hello.system) || viewHas(hello, "card-files"),
    // An older desktop reads a card's file strictly; a phone ignores the origin.
    fileOrigins: isPhoneSystem(hello.system) || listsChange(hello.changes, MERGE_CARD_FILES),
    // An older desktop reads a card's file strictly; a phone ignores the kind.
    fileKinds: isPhoneSystem(hello.system) || listsChange(hello.changes, CARD_FILE_KIND),
    // A view without the command's mark, the phone included, gets the line without it.
    through: viewHas(hello, "from-the-command"),
    // A view from before the voice's presses reads the mark as the command's alone.
    throughVoice: listsChange(hello.changes, CARD_VOICE_PRESSES),
    // An older desktop or phone reads answers strictly: a view gets the mark once its hello lists it.
    skipped: listsChange(hello.changes, CARD_ANSWER_SKIPPED),
    // A view that draws no place, the phone included, reads each such note as a line of words.
    places: listsChange(hello.changes, CARD_NOTE_PLACES),
    // An older desktop reads a card strictly; a phone ignores the lists until it answers them.
    liveReads: isPhoneSystem(hello.system) || listsChange(hello.changes, CARD_LIVE_READS),
    // An older view reads who answers as a closed set, or draws a plain field beside a masked one.
    answeredByCrewmate: listsChange(hello.changes, CARD_ANSWERED_BY_CREWMATE),
    // An older desktop reads a thread line strictly; a phone gets the pictures once it lists them.
    sent: listsChange(hello.changes, SENT_PICTURES),
    sentFiles: listsChange(hello.changes, SENT_FILES),
    // A view that words no thread line's fact, the phone included, reads it in this home's language.
    lineSaid: listsChange(hello.changes, THREAD_LINE_SAID),
    // An older desktop reads a change link strictly, so it reads its English label alone.
    revisionSaid: listsChange(hello.changes, REVISION_LINK_SAID),
    planSteps: listsChange(hello.changes, PLAN_STEPS_IN_BODY),
    fseventsd: listsChange(hello.changes, FSEVENTSD_RESOURCE_READING),
    fseventsdAutomatic: listsChange(hello.changes, FSEVENTSD_AUTO_RESTART),
    modelEffort: isPhoneSystem(hello.system) || listsChange(hello.changes, FIRSTMATE_CARD_EFFORT),
    askedReplied: isPhoneSystem(hello.system) || listsChange(hello.changes, CARD_ASKED_REPLIED),
    // An older desktop reads a card strictly; a phone ignores the mark.
    appNote: isPhoneSystem(hello.system) || listsChange(hello.changes, CARD_APP_NOTE),
  };
}

/**
 * How a view is sent a push that stays outside the numbering: as a `live`
 * frame, under the newest number for a view from before its change, or not at
 * all, as a phone, which never reads it.
 */
export type Unnumbered = "live" | "numbered" | "none";

export function unnumberedFor(hello: ViewHello, name: FoldedInto16): Unnumbered {
  if (isPhoneSystem(hello.system)) return "none";
  return viewHas(hello, name) ? "live" : "numbered";
}

/** The look's later choices and panel reads a view does not have, which it cannot read (`lookFor`). */
export function unreadLook(hello: ViewHello): string[] {
  return [
    ...(listsChange(hello.changes, FORGE_COMMIT_IDENTITY) ? [] : ["commitIdentity"]),
    ...(listsChange(hello.changes, FORGE_ACCOUNTS) ? [] : [FORGE_ACCOUNTS_UNREAD]),
    ...(listsChange(hello.changes, FORGE_ACCOUNT_ADDRESS) ? [] : ["accountAddress"]),
    ...(viewHas(hello, "language-choice") ? [] : ["language"]),
    ...(viewHas(hello, "font-choice") ? [] : ["fonts"]),
    ...(listsChange(hello.changes, AMBIENT_MUSIC) ? [] : ["ambientMusic", "ambientVolume"]),
    ...(listsChange(hello.changes, AMBIENT_PAUSE) ? [] : ["ambientPaused"]),
    ...(listsChange(hello.changes, AMBIENT_STYLE) ? [] : ["ambientStyle"]),
    ...(listsChange(hello.changes, AMBIENT_AWAY) ? [] : ["ambientPlaysWhenAway"]),
    ...(listsChange(hello.changes, CREW_GROUPING) ? [] : ["crewGrouping"]),
    ...(listsChange(hello.changes, CREW_GROUPING_NONE) ? [] : [CREW_GROUPING_NONE_UNREAD]),
    ...(listsChange(hello.changes, CREW_LABELS) ? [] : ["crewLabels"]),
    ...(listsChange(hello.changes, CARD_VIEW) ? [] : ["cardView"]),
    ...(listsChange(hello.changes, SIDE_BY_SIDE_VIEWS) ? [] : ["sideBySideViews"]),
    ...(listsChange(hello.changes, PRIVATE_DETAILS_SHOWN) ? [] : ["privateDetailsShown"]),
    ...(listsChange(hello.changes, SMALLER_SIZES) ? [] : [SIZES_BELOW_100]),
    ...(listsChange(hello.changes, COLOR_THEME) ? [] : ["colorTheme"]),
    ...(listsChange(hello.changes, OWN_COLOR_THEMES) ? [] : ["ownColorThemes"]),
    ...(listsChange(hello.changes, THEME_LOOKS) ? [] : [THEME_LOOKS_UNREAD]),
    ...(listsChange(hello.changes, USAGE_WRAPPED_CHOICES) ? [] : ["usageWrapped"]),
    ...(listsChange(hello.changes, USAGE_WRAPPED_OPENED) ? [] : ["usageWrappedOpened"]),
    ...(listsChange(hello.changes, SETTINGS_CURRENT) ? [] : ["settings.current"]),
    ...(listsChange(hello.changes, AMBIENT_OWN_STYLES) &&
    listsChange(hello.changes, AMBIENT_OWN_STYLES_UNCAPPED)
      ? []
      : ["ambientOwnStyles"]),
    // Not the look, but read as strictly: where devices find a Windows home.
    ...(listsChange(hello.changes, DEVICE_ADDS_BY_ADDRESS) ? [] : ["addsByAddress"]),
    // The addresses a window gave a home, read as strictly.
    ...(listsChange(hello.changes, HOME_ADDED_ADDRESSES) ? [] : ["added"]),
    // What the browser door's port found, read as strictly.
    ...(listsChange(hello.changes, BROWSER_DOOR_FIREWALL) ? [] : ["browserFirewall"]),
    // A computer's work saved before its update, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, WORK_UPDATE_SAVING) ? [] : ["updateWork"]),
    // A computer's update its save's limit let go, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, UPDATE_LET_GO_CHANGE) ? [] : ["updateLetGo"]),
    // A device's update, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, COMPUTER_UPDATING) ? [] : ["updating"]),
    // A device's restart, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, COMPUTER_RESTARTING) ? [] : ["restarting"]),
    // A computer's awake line, which an older view's strict device list and own names cannot read.
    ...(listsChange(hello.changes, COMPUTER_AWAKE) ? [] : ["awake"]),
    // A computer's scheduler switch, which an older view's strict device list and own names cannot read.
    ...(listsChange(hello.changes, LOAD_SCHEDULER) ? [] : ["scheduler"]),
    // A computer's work hours, which an older view's strict device list and own names cannot read.
    ...(listsChange(hello.changes, COMPUTER_WORK_HOURS) ? [] : ["workHours"]),
    // A work service that could not join its home, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, WORK_JOINS_HOME) ? [] : ["joinFailed"]),
    // A device's own name under the one the person chose, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, DEVICE_SAVED_NAMES) ? [] : ["ownName"]),
    ...(listsChange(hello.changes, COMPUTER_TAILNET) ? [] : ["tailscaleCaller"]),
    // The Tailscale device a browser is open from, which an older view's strict browsers list cannot read.
    ...(listsChange(hello.changes, BROWSER_DOOR_TAILNET) ? [] : [BROWSER_CALLER_UNREAD]),
    // A phone's own Tailscale, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, PHONE_TAILSCALE) ? [] : ["phoneTailscale"]),
    ...(listsChange(hello.changes, PACKAGE_KEPT_COPY) ? [] : ["keepsOwnCopy"]),
    // A computer's switches, which an older view's strict device list cannot read; it reads the narrower kind instead.
    ...(listsChange(hello.changes, DEVICE_ABILITIES_CHANGE) ? [] : ["abilities"]),
    // A computer on its system package, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, SYSTEM_PACKAGE_HELLO) ? [] : ["systemPackage"]),
    // A computer's package install order, its line by hand and that line's Ubuntu guess, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, PACKAGE_INSTALL_ORDER) ? [] : PACKAGE_INSTALL_ORDER_FIELDS),
    ...(listsChange(hello.changes, MCP_COMMAND_EDIT) ? [] : ["runsRevision"]),
    // Where an MCP server's row runs, which an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, INTEGRATION_RUNS_AT) ? [] : ["runsAt"]),
    // A row's Use on and its other rows of one service, which an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, INTEGRATION_USE_ON) ? [] : INTEGRATION_USE_ON_FIELDS),
    // Further Google accounts, which an older view reads as one Google row.
    ...(listsChange(hello.changes, GOOGLE_ACCOUNTS) ? [] : [GOOGLE_ACCOUNTS_UNREAD]),
    // A browser sign-in's attempt, which an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, SIGN_IN_ATTEMPTS) ? [] : ["signInAttempt"]),
    // The host an own app's secret goes to, which an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, MCP_OWN_APP_TOKEN_HOST) ? [] : ["signInTokenHost"]),
    // X's credits line, which an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, X_INTEGRATION) ? [] : ["outOfCredits"]),
    // Discord's rows and chip, a kind an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, DISCORD_INTEGRATION) ? [] : [DISCORD_UNREAD]),
    // The rows of panels that offer actions, a kind an older view's strict integrations view cannot read.
    ...(listsChange(hello.changes, PANEL_OFFERS) ? [] : [PANEL_OFFERS_UNREAD]),
    // An Android phone's system word, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, ANDROID_SYSTEM) ? [] : ["androidSystem"]),
    // A switch's policy reason, which an older view's strict device list cannot read.
    ...(listsChange(hello.changes, REMOTE_ALLOW_LIST) ? [] : ["abilityFixedPolicy"]),
  ];
}
