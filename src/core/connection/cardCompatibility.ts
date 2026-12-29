import { type SentFile, type SentPictures, shownLineText } from "@shared/attachments";
import { withoutSkipped } from "@shared/cardAnswerLines";
import { CARD_DRAFTS } from "@shared/cardDrafts";
import { type CardNote, markNumbers, noteText, noteTexts } from "@shared/cardNotes";
import { CHOICE_ATTACHMENTS } from "@shared/choiceCarried";
import type { Spelling } from "@shared/codeNames";
import {
  type DecisionsView,
  decisionsViewBeforeCatalog,
  decisionsViewBeforeChecks,
  decisionsViewBeforeGemini,
  decisionsViewBeforeLastUse,
  decisionsViewBeforeProviders,
} from "@shared/decisions";
import { type DeviceAbilities, narrowedKind } from "@shared/deviceAbilities";
import {
  FSEVENTSD_AUTO_OFF_OP,
  FSEVENTSD_AUTO_RESTART_OP,
  FSEVENTSD_RESTART_OP,
} from "@shared/hostOps";
import { saidSchema, wordedLine } from "@shared/i18n/said";
import type { IntegrationKind } from "@shared/integrations";
import { withoutPlanStepsPanel } from "@shared/planStepsInBody";
import { secretKeepFields } from "@shared/secrets";
import { PHONE_TAILSCALE_CHANGE } from "@shared/tailscale";
import { PACKAGE_KEPT_COPY_CHANGE } from "@shared/workUpdate";
import { contractChange, listsChange } from "./contractChanges";
import { type JournalEntry, pushFrameIn } from "./journal";
import { type ActionReads, frameWithoutUnreadActions } from "./taskAllow";

export const FORGE_COMMIT_IDENTITY = contractChange("forge-commit-identity");
/** Several sign-ins on one code host, each by its key (`forge-accounts.md`). */
export const FORGE_ACCOUNTS = contractChange("forge-accounts");
/** A sign-in's private commit address (`forge-account-address.md`). */
export const FORGE_ACCOUNT_ADDRESS = contractChange("forge-account-address");
/** The ambient music's switch and volume in the look (`ambient-music.md`). */
export const AMBIENT_MUSIC = contractChange("ambient-music");
export const AMBIENT_PAUSE = contractChange("ambient-pause");
export const AMBIENT_STYLE = contractChange("ambient-style");
export const AMBIENT_AWAY = contractChange("ambient-away");
export const CREW_GROUPING = contractChange("crew-grouping");
/** No grouping in the look's crew grouping (`crew-grouping-none.md`). */
export const CREW_GROUPING_NONE = contractChange("crew-grouping-none");
/**
 * What `unreadLook` names for a view without `crew-grouping-none`: a value of
 * a field rather than a field, so `lookFor` sends it by computer for none,
 * which its strict look and the crew grouping pair cannot read.
 */
export const CREW_GROUPING_NONE_UNREAD = "crewGroupingNone";
/** What crew labels show in the look, and a panel's read of it (`crew-labels.md`). */
export const CREW_LABELS = contractChange("crew-labels");
/** The list view of the main stage in the look (`card-view.md`). */
export const CARD_VIEW = contractChange("card-view");
/** Side-by-side views on wide windows in the look (`side-by-side-views.md`). */
export const SIDE_BY_SIDE_VIEWS = contractChange("side-by-side-views");
/** Personal details drawn in the open, in the look (`private-details-shown.md`). */
export const PRIVATE_DETAILS_SHOWN = contractChange("private-details-shown");
/** Sizes below 100 in the look (`smaller-sizes.md`). */
export const SMALLER_SIZES = contractChange("smaller-sizes");
/**
 * What `unreadLook` names for a view without `smaller-sizes`: values of a
 * field rather than a field, so `lookFor` sends it 100 for a size below 100
 * and keeps every other size.
 */
export const SIZES_BELOW_100 = "sizesBelow100";
/** A built-in color theme over Dark or Light in the look (`color-theme.md`). */
export const COLOR_THEME = contractChange("color-theme");
/** The person's own color themes in the look (`own-color-themes.md`). */
export const OWN_COLOR_THEMES = contractChange("own-color-themes");
/** An own theme's look beside its colors (`theme-looks.md`). */
export const THEME_LOOKS = contractChange("theme-looks");
/** What `unreadLook` names for a view without `theme-looks`: a field of each own theme, not of the look. */
export const THEME_LOOKS_UNREAD = "ownColorThemes.look";
export const AMBIENT_OWN_STYLES = contractChange("ambient-own-styles");
/** Own styles past the 12 an older view reads (`ambient-own-styles-uncapped.md`). */
export const AMBIENT_OWN_STYLES_UNCAPPED = contractChange("ambient-own-styles-uncapped");
/** The Wrapped view's saved options in the look (`usage-wrapped-choices.md`). */
export const USAGE_WRAPPED_CHOICES = contractChange("usage-wrapped-choices");
/** The day Wrapped last opened, in the look (`usage-wrapped-opened.md`). */
export const USAGE_WRAPPED_OPENED = contractChange("usage-wrapped-opened");

/**
 * The panel read `settings.current` (`settings-current.md`). A view without
 * it decodes a panel's reads as a closed list, so `unreadLook` names the read
 * and `lookFor` leaves out each panel that declares it.
 */
export const SETTINGS_CURRENT = contractChange("settings-current");
const SETTINGS_READ = "settings.current";

/** Where devices find a home says when it cannot add a computer by its address (`device-adds-by-address.md`). */
export const DEVICE_ADDS_BY_ADDRESS = contractChange("device-adds-by-address");

/** A computer the home follows the update of reads updating (`computer-updating.md`). */
export const COMPUTER_UPDATING = contractChange("computer-updating");
/** A computer the home follows the restart of reads restarting (`computer-restarting.md`). */
export const COMPUTER_RESTARTING = contractChange("computer-restarting");

/** The hours a computer takes work the app places, on its row and the home's own names (`computer-work-hours.md`). */
export const COMPUTER_WORK_HOURS = contractChange("computer-work-hours");
/** A computer's line about staying awake while it works, on its row and the home's own names (`computer-awake.md`). */
export const COMPUTER_AWAKE = contractChange("computer-awake");

/** A computer's System resource scheduler switch (`load-scheduler.md`). */
export const LOAD_SCHEDULER = contractChange("load-scheduler");
/** Only views listing this change can read `joinFailed` on the strict device list (`work-joins-home.md`). */
export const WORK_JOINS_HOME = contractChange("work-joins-home");
/** A device's own name beside the name the person chose for it (`device-saved-names.md`). */
export const DEVICE_SAVED_NAMES = contractChange("device-saved-names");
/** Built-in Tailscale device support (`computer-tailnet.md`). */
export const COMPUTER_TAILNET = contractChange("computer-tailnet");
/** The Tailscale device a browser's newest tab is open from, on the browsers list (`browser-door-tailnet.md`). */
export const BROWSER_DOOR_TAILNET = contractChange("browser-door-tailnet");
/** What `unreadLook` names for a view without `browser-door-tailnet`, apart from a device's own caller. */
export const BROWSER_CALLER_UNREAD = "browserTailscaleCaller";
/** Addresses a window gave its home, and Remove on one (`home-added-addresses.md`). */
export const HOME_ADDED_ADDRESSES = contractChange("home-added-addresses");
/** A Linux home's firewall at the browser door's port, beside where devices find it (`browser-door-firewall.md`). */
export const BROWSER_DOOR_FIREWALL = contractChange("browser-door-firewall");
/** A phone's own Tailscale on its device entry (`phone-tailscale.md`). */
export const PHONE_TAILSCALE = contractChange(PHONE_TAILSCALE_CHANGE);
/** The answers and push of where devices find a home, which an older desktop reads strictly. */
const ADDRESS_CHANNELS = new Set(["inf:devices:addresses", "inf:devices:address:set"]);

/** A view that can edit a local MCP command reads the row’s capability flag. */
export const MCP_COMMAND_EDIT = contractChange("mcp-command-edit");
/**
 * A view that names a browser sign-in's attempt reads it in the integrations
 * view's `signingIn`, which an older view reads strictly.
 */
export const SIGN_IN_ATTEMPTS = contractChange("integration-sign-in-attempts");
/** A view that reads where an MCP server's row runs (`integration-runs-at.md`), which an older view reads strictly. */
export const INTEGRATION_RUNS_AT = contractChange("integration-runs-at");
/** A view that reads a row's Use on (`integration-use-on.md`), which an older view reads strictly. */
export const INTEGRATION_USE_ON = contractChange("integration-use-on");
/** The integrations row fields an older view without `integration-use-on` cannot read. */
export const INTEGRATION_USE_ON_FIELDS = ["takesUseOn", "useOn", "useOnUnread", "several"] as const;
/**
 * Several Google accounts (`google-accounts.md`): a view without the change
 * reads one Google row, so it gets the first account's alone.
 */
export const GOOGLE_ACCOUNTS = contractChange("google-accounts");
/** What `unreadLook` names for a view without `google-accounts`. */
export const GOOGLE_ACCOUNTS_UNREAD = "googleAccounts";
/** The first Google account's connection id, the one an older view reads. */
const FIRST_GOOGLE = "google";
/**
 * A view that reads the host an own app's code and secret go to in the
 * integrations view's `signingIn`, which an older view reads strictly.
 */
export const MCP_OWN_APP_TOKEN_HOST = contractChange("mcp-own-app-token-host");
/** X's row: its credits line and a second row's kept app (`x-integration.md`). */
export const X_INTEGRATION = contractChange("x-integration");
/** Discord's kind, its rows and its setup's request (`discord-integration.md`). */
export const DISCORD_INTEGRATION = contractChange("discord-integration");
/** What `unreadLook` names for a view without `discord-integration`. */
export const DISCORD_UNREAD = "discord";
/** A panel's kind, the rows of the panels that offer actions (`panel-offers.md`). */
export const PANEL_OFFERS = contractChange("panel-offers");
/** What `unreadLook` names for a view without `panel-offers`. */
export const PANEL_OFFERS_UNREAD = "panelOffers";

/** A computer that runs work saves its own crew's work before its update (`work-update-saving.md`). */
export const WORK_UPDATE_SAVING = contractChange("work-update-saving");
/** A computer's save before its update answers past closed conversations it let go of (`work-update-save-past-let-go.md`). */
export const WORK_UPDATE_SAVE_PAST_LET_GO = contractChange("work-update-save-past-let-go");
/** A Linux computer on its system package says so, and the device list carries it (`system-package-hello.md`). */
export const SYSTEM_PACKAGE_HELLO = contractChange("system-package-hello");
/** A computer's package install order, and its line by hand, on the device list (`package-install-order.md`). */
export const PACKAGE_INSTALL_ORDER = contractChange("package-install-order");
/** The device list fields an older view without `package-install-order` cannot read. */
export const PACKAGE_INSTALL_ORDER_FIELDS = [
  "packageOrder",
  "packageLine",
  "packageLineUbuntu",
] as const;
/** A computer's update its save's limit let go, from an older home (`update-save-limit.md`). */
export const UPDATE_LET_GO_CHANGE = contractChange("update-save-limit");
/** A device's fields an older view's strict device list cannot read, by their names in its unread list. */
export const PACKAGE_KEPT_COPY = contractChange(PACKAGE_KEPT_COPY_CHANGE);

/**
 * An Android phone is a device whose system is `android` (`android-system.md`).
 * An older view's strict device list cannot read that word, so `unreadLook`
 * names it and `lookFor` says `ios` for such a phone instead.
 */
export const ANDROID_SYSTEM = contractChange("android-system");
const ANDROID_UNREAD = "androidSystem";

/**
 * A switch the organization's policy keeps closed reads fixed for `policy`
 * (`remote-allow-list.md`). An older view's strict device list cannot read
 * that reason, so `unreadLook` names it and the switch reaches it off with no
 * reason, as one the captain turned off.
 */
export const REMOTE_ALLOW_LIST = contractChange("remote-allow-list");
const POLICY_FIXED_UNREAD = "abilityFixedPolicy";

const DEVICE_FIELDS = [
  "awake",
  "scheduler",
  "keepsOwnCopy",
  "updateWork",
  "updating",
  "restarting",
  "systemPackage",
  ...PACKAGE_INSTALL_ORDER_FIELDS,
  "updateLetGo",
  "ownName",
  "joinFailed",
  "tailscaleCaller",
  "abilities",
  "phoneTailscale",
];

/** A skipped question's answer marked as a skip (`card-answer-skipped.md`). */
export const CARD_ANSWER_SKIPPED = contractChange("card-answer-skipped");

/** Each open card's unsent draft, read and followed by every window (`card-drafts.md`). */
export const CARD_DRAFTS_CHANGE = contractChange(CARD_DRAFTS);

/** A note's place in a picture, and the page a note marks (`card-note-places.md`). */
export const CARD_NOTE_PLACES = contractChange("card-note-places");

/**
 * A line's notes for a reader that draws notes and reads no place: each note with a place is
 * folded into the line's words, numbered as the whole reply numbers its marks, and the rest stay notes.
 */
function withoutPlaces(text: unknown, notes: readonly CardNote[]): Record<string, unknown> {
  const marks = markNumbers(notes);
  const plain = notes.filter((note) => !note.place && !note.page);
  const folded = notes.flatMap((note, index) =>
    note.place || note.page ? [noteText(note, marks[index])] : [],
  );
  if (folded.length === 0) return { notes };
  return {
    ...(plain.length > 0 ? { notes: plain } : {}),
    text: [text, ...folded].filter(Boolean).join("\n"),
  };
}

/** A card button that carries the field's notes, files and pictures (`choice-attachments.md`). */
const CHOICE_ATTACHMENTS_CHANGE = contractChange(CHOICE_ATTACHMENTS);

/** The pictures a captain's line or choice sent, each read with `inf:pictures:sent` (`sent-pictures.md`). */
export const SENT_PICTURES = contractChange("sent-pictures");

/** A captain's line's text files and their words apart from them (`sent-files.md`). */
export const SENT_FILES = contractChange("sent-files");

/** A change link's fact beside its English label (`revision-link-said.md`). */
export const REVISION_LINK_SAID = contractChange("revision-link-said");

/** A plan card's steps for the captain drawn in its body, beside when each part starts (`plan-steps-in-body.md`). */
export const PLAN_STEPS_IN_BODY = contractChange("plan-steps-in-body");

/** The replies that may hold a past card. */
const PAST_CARD_CHANNELS = new Set(["inf:cards:show", "inf:cards:past", "inf:cards:show-past"]);

/** A past card's task key for its PAST strip (`past-card-task-key.md`). */
export const PAST_CARD_TASK_KEY = contractChange("past-card-task-key");

export const CARD_LABEL_FACTS = contractChange("card-label-facts");
/** A past card's files for the captain (`past-card-files.md`). */
export const PAST_CARD_FILES = contractChange("past-card-files");
/** A past card saying its merge note was never shown (`quiet-merge-notes.md`). */
export const QUIET_MERGE_NOTES = contractChange("quiet-merge-notes");
export const FIRSTMATE_CARD_EFFORT = contractChange("firstmate-card-effort");

/**
 * A past card for its reader, which reads it strictly: one whose hello does not list
 * `choice-attachments` gets it without what its closing choice carried, one that lists it but not
 * `sent-pictures` gets what was carried without the pictures' `sent`, one that does not list
 * `sent-files` gets it without its text files' `files`, one that does not list
 * `past-card-task-key` gets it without its task key, which such a window reads for itself, and one
 * that does not list `past-card-files` gets it without its files for the captain, and one that does not
 * list `quiet-merge-notes` reads an unshown merge note as taken down by the app. One that
 * does not list `plan-steps-in-body` draws a plan's steps above the body itself, so it gets the body
 * without the host's panel of them.
 */
export function pastCardFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
  readsModelEffort = listsChange(changes, FIRSTMATE_CARD_EFFORT),
): unknown {
  if (!PAST_CARD_CHANNELS.has(channel) || !value || typeof value !== "object") return value;
  const readsCarried = listsChange(changes, CHOICE_ATTACHMENTS_CHANGE);
  const unread = [
    ...(readsCarried ? [] : ["carried"]),
    ...(listsChange(changes, PAST_CARD_TASK_KEY) ? [] : ["taskKey"]),
    ...(listsChange(changes, PAST_CARD_FILES) ? [] : ["files"]),
    ...(readsModelEffort ? [] : ["modelEffort"]),
  ];
  let asSent = value as Record<string, unknown>;
  if (
    !listsChange(changes, CARD_LABEL_FACTS) &&
    asSent.ending &&
    typeof asSent.ending === "object" &&
    "labelSaid" in asSent.ending
  ) {
    const { labelSaid: _fact, ...ending } = asSent.ending;
    asSent = { ...asSent, ending };
  }
  if (
    !listsChange(changes, QUIET_MERGE_NOTES) &&
    asSent.ending &&
    typeof asSent.ending === "object" &&
    "quietMerge" in asSent.ending
  ) {
    const { quietMerge: _unshown, ...ending } = asSent.ending;
    asSent = { ...asSent, ending };
  }
  const record =
    typeof asSent.body === "string" && !listsChange(changes, PLAN_STEPS_IN_BODY)
      ? { ...asSent, body: withoutPlanStepsPanel(asSent.body) }
      : asSent;
  const carried =
    readsCarried && record.carried && typeof record.carried === "object"
      ? (record.carried as Record<string, unknown>)
      : undefined;
  const carriedUnread = [
    ...(listsChange(changes, SENT_PICTURES) ? [] : ["sent"]),
    ...(listsChange(changes, SENT_FILES) ? [] : ["files"]),
  ].filter((field) => carried && field in carried);
  if (!carriedUnread.length && !unread.some((field) => field in record)) return record;
  const rest = Object.fromEntries(
    Object.entries(record).filter(([field]) => !unread.includes(field)),
  );
  if (!carried || !carriedUnread.length) return rest;
  return {
    ...rest,
    carried: Object.fromEntries(
      Object.entries(carried).filter(([field]) => !carriedUnread.includes(field)),
    ),
  };
}

/** A merge card's files from its saved story and their rows' origins (`merge-card-files.md`). */
export const MERGE_CARD_FILES = contractChange("merge-card-files");

/** A card thread line's fact beside its English (`thread-line-said.md`). */
export const THREAD_LINE_SAID = contractChange("thread-line-said");

/** A crewmate card's declared live reads and views (`card-live-reads.md`). */
export const CARD_LIVE_READS = contractChange("card-live-reads");

/** A note Infinitary wrote from its own copy, marked `appNote` (`card-app-note.md`). */
export const CARD_APP_NOTE = contractChange("card-app-note");

/** The app's own card answered by the crewmate that asked (`card-answered-by-crewmate.md`). */
export const CARD_ANSWERED_BY_CREWMATE = contractChange("card-answered-by-crewmate");

/** A question its task's close took down, ended by the app (`card-ended-by-app.md`). */
export const CARD_ENDED_BY_APP = contractChange("card-ended-by-app");

/** A card's origin line naming a reply's source card and carrying `cardId` (`card-asked-replied.md`). */
export const CARD_ASKED_REPLIED = contractChange("card-asked-replied");

/** A call's voice answering the card in front: a captain's line marked `voice` (`card-voice-presses.md`). */
export const CARD_VOICE_PRESSES = contractChange("card-voice-presses");

/** Strict older desktops need fields removed; readers without annotations keep a readable note. */
export function threadLinesFor(
  value: unknown,
  reads: {
    sharing: boolean;
    annotations: boolean;
    through?: boolean;
    /** Whether the view reads a line marked as a call's voice's, not only the command's (`CARD_VOICE_PRESSES`). */
    throughVoice?: boolean;
    skipped?: boolean;
    places?: boolean;
    sent?: boolean;
    sentFiles?: boolean;
    /** Whether the view words a line's fact itself (`THREAD_LINE_SAID`). */
    said?: boolean;
    /** Whether the view reads a change link's fact (`REVISION_LINK_SAID`). */
    revisionSaid?: boolean;
  },
): unknown {
  if (Array.isArray(value)) return value.map((entry) => threadLinesFor(entry, reads));
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.messages))
    return Array.isArray(record.cards)
      ? { ...record, cards: record.cards.map((card) => threadLinesFor(card, reads)) }
      : value;
  // A reader from before `card-answer-skipped` reads answers strictly.
  const answers = (value: unknown) => (reads.skipped === false ? withoutSkipped(value) : value);
  return {
    ...record,
    ...("answers" in record ? { answers: answers(record.answers) } : {}),
    messages: record.messages.map((message) => {
      if (!message || typeof message !== "object") return message;
      const {
        contributor,
        answersMessage,
        clarification,
        notes,
        through,
        sent,
        files,
        words,
        said,
        ...line
      } = message as Record<string, unknown>;
      // A reader that words no fact reads the line in the home's language, as it was saved before.
      if (!reads.said && said !== undefined && typeof line.text === "string") {
        const fact = saidSchema.safeParse(said);
        if (fact.success) line.text = wordedLine({ text: line.text, said: fact.data });
      }
      // A reader without the file rows reads the captain's words and the files' names, never the preview.
      if (
        !reads.sentFiles &&
        Array.isArray(files) &&
        typeof words === "string" &&
        typeof line.text === "string"
      )
        line.text = shownLineText({
          text: line.text,
          words,
          files: files as SentFile[],
          sent: sent as SentPictures | undefined,
        });
      if (!reads.revisionSaid) {
        if ("revision" in line) line.revision = withoutLinkSaid(line.revision);
        if ("revisionShown" in line) line.revisionShown = withoutLinkSaid(line.revisionShown);
      }
      return {
        ...line,
        ...("answers" in line ? { answers: answers(line.answers) } : {}),
        ...(reads.through && through && (through !== "voice" || reads.throughVoice)
          ? { through }
          : {}),
        ...(reads.sent && sent ? { sent } : {}),
        ...(reads.sentFiles && files ? { files } : {}),
        ...(reads.sentFiles && words !== undefined ? { words } : {}),
        ...(reads.said && said !== undefined ? { said } : {}),
        ...(reads.sharing ? { contributor, answersMessage, clarification } : {}),
        ...(reads.annotations
          ? notes
            ? reads.places === false && Array.isArray(notes)
              ? withoutPlaces(line.text, notes as CardNote[])
              : { notes }
            : {}
          : notes && Array.isArray(notes)
            ? {
                text: [line.text, ...noteTexts(notes as CardNote[])].filter(Boolean).join("\n"),
              }
            : {}),
      };
    }),
  };
}

/** A line's change links without the facts their labels were worded from, for a view that reads them strictly. */
function withoutLinkSaid(links: unknown): unknown {
  if (!links || typeof links !== "object") return links;
  const record = links as Record<string, unknown>;
  if (!Array.isArray(record.targets)) return links;
  return {
    ...record,
    targets: record.targets.map((target) => {
      if (!target || typeof target !== "object") return target;
      const { said: _said, ...plain } = target as Record<string, unknown>;
      return plain;
    }),
  };
}

/**
 * A view reads the look strictly, so each choice added after it - the
 * language (`language-choice`) and the fonts (`font-choice`) when it is
 * older than major 16, and the ambient music (`ambient-music`) - is left out
 * of the look it is pushed or answered when its hello does not list that
 * name; a view keeps its own look and never needs the home's. Where
 * devices find a home is read as strictly, so a Windows home's
 * `addsByAddress` (`device-adds-by-address`) is left out the same way, and
 * so are a device's `updateWork` (`work-update-saving`), `updating`
 * (`computer-updating`), `restarting` (`computer-restarting`) and
 * `systemPackage` (`system-package-hello`), `ownName` (`device-saved-names`), `phoneTailscale`
 * (`phone-tailscale`), `packageOrder`, `packageLine`
 * and `packageLineUbuntu` (`package-install-order`) on the device list, and an update question's
 * `line` (`package-install-order`) and a password question's `continues` (`update-save-limit`),
 * whose answer then saves as Update does. A browser's `tailscaleCaller`
 * (`browser-door-tailnet`) is left out of the browsers list.
 */
export function lookFor(channel: string, value: unknown, unread: readonly string[]): unknown {
  if (unread.length === 0 || !value || typeof value !== "object") return value;
  const signInFields = [
    ...(unread.includes("commitIdentity") ? ["commitIdentity", "identityRevision"] : []),
    ...(unread.includes("accountAddress") ? ["accountAddress"] : []),
  ];
  const forgeRows =
    [
      "inf:forges",
      "inf:forges:list",
      "inf:forges:cancel",
      "inf:forges:commit-identity",
      "inf:forges:sign-out",
    ].includes(channel) &&
    "signIns" in value &&
    Array.isArray(value.signIns);
  if (forgeRows && (signInFields.length > 0 || unread.includes(FORGE_ACCOUNTS_UNREAD))) {
    // A view from before several accounts reads one row per host: each host's first account.
    const rows = unread.includes(FORGE_ACCOUNTS_UNREAD)
      ? firstAccountRows(value.signIns as unknown[]).map((row) => without(row, ["key", "user"]))
      : (value.signIns as unknown[]);
    return {
      ...value,
      signIns: signInFields.length > 0 ? rows.map((row) => without(row, signInFields)) : rows,
    };
  }
  if (channel === "inf:settings:appearance:get") return appearanceFor(value, unread);
  if (THEME_LIST_CHANNELS.has(channel) && unread.includes(THEME_LOOKS_UNREAD))
    return withoutThemeLooks(value);
  if (
    unread.includes(CREW_GROUPING_NONE_UNREAD) &&
    (channel === "inf:settings:crew-grouping:get" || channel === "inf:settings:crew-grouping:set")
  )
    return (value as { grouping?: unknown }).grouping === "none" ? { grouping: "computer" } : value;
  if (ADDRESS_CHANNELS.has(channel)) return without(value, unread);
  if (browsersRead(channel, unread) && "browsers" in value && Array.isArray(value.browsers))
    return {
      ...value,
      browsers: value.browsers.map((browser) => without(browser, ["tailscaleCaller"])),
    };
  if (devicesRead(channel, unread)) {
    const fields = DEVICE_FIELDS.filter((field) => unread.includes(field));
    // An update's question for the address carries the line by hand, and a
    // password asked again its name, which an older view's strict question
    // cannot read either.
    const asked =
      "asks" in value
        ? [
            ...(unread.includes("packageLine") ? ["line", "lineUbuntu"] : []),
            ...(unread.includes("updateLetGo") ? ["continues"] : []),
          ]
        : [];
    const drop = (device: unknown) => {
      const kept = without(unread.includes("abilities") ? withNarrowedKind(device) : device, [
        ...fields,
        ...asked,
      ]);
      const told = unread.includes(POLICY_FIXED_UNREAD) ? withoutPolicyReason(kept) : kept;
      return unread.includes(ANDROID_UNREAD) ? androidAsIos(told) : told;
    };
    return Array.isArray(value) ? value.map(drop) : drop(value);
  }
  if (channel === "inf:plugins:personal:list" || channel === "inf:plugins:personal") {
    return unread.includes(SETTINGS_READ) ? panelsWithoutSettingsRead(value) : value;
  }
  if (integrationRowsRead(channel, unread)) {
    type Listed = {
      integrations: object[];
      signingIn?: object;
      addable?: object[];
      otherAccount?: object;
    };
    const view = value as Partial<Listed> & { view?: Listed };
    const strip = (whole: Listed): object => {
      const known = unread.includes(DISCORD_UNREAD) ? withoutKind(whole, "discord") : whole;
      const read = unread.includes(PANEL_OFFERS_UNREAD) ? withoutKind(known, "panel") : known;
      const listed = unread.includes(GOOGLE_ACCOUNTS_UNREAD) ? firstGoogleOnly(read) : read;
      const rowFields = [
        "runsRevision",
        "runsAt",
        "outOfCredits",
        ...INTEGRATION_USE_ON_FIELDS,
      ].filter((field) => unread.includes(field));
      const rows =
        rowFields.length > 0
          ? {
              ...(unread.includes("runsRevision")
                ? (without(listed, ["refreshPending"]) as object)
                : listed),
              integrations: listed.integrations.map((row) => without(row, rowFields)),
            }
          : listed;
      const signInFields = [
        ...(unread.includes("signInAttempt") ? ["attempt"] : []),
        ...(unread.includes("signInTokenHost") ? ["tokenHost"] : []),
      ];
      return signInFields.length > 0 && listed.signingIn
        ? { ...rows, signingIn: without(listed.signingIn, signInFields) }
        : rows;
    };
    if (Array.isArray(view.integrations)) return strip(view as Listed);
    if (Array.isArray(view.view?.integrations)) return { ...view, view: strip(view.view) };
  }
  if (channel !== "inf:shell:preferences") return value;
  const look = value as Record<string, unknown>;
  return { ...look, appearance: appearanceFor(look.appearance, unread) };
}

function panelsWithoutSettingsRead(value: object): unknown {
  const keep = (panel: { reads?: readonly string[] }) => !panel.reads?.includes(SETTINGS_READ);
  const snapshot = value as {
    extensions?: { reads?: string[] }[];
    drafts?: { reads?: string[] }[];
  };
  return {
    ...snapshot,
    ...(snapshot.extensions ? { extensions: snapshot.extensions.filter(keep) } : {}),
    ...(snapshot.drafts ? { drafts: snapshot.drafts.filter(keep) } : {}),
  };
}

function withoutPolicyReason(device: unknown): unknown {
  if (!device || typeof device !== "object" || !("abilities" in device)) return device;
  const { abilities } = device as { abilities?: DeviceAbilities };
  if (!abilities) return device;
  const plain = (one: DeviceAbilities["control"]) =>
    one.fixed === "policy" ? { on: one.on } : one;
  return {
    ...device,
    abilities: { control: plain(abilities.control), work: plain(abilities.work) },
  };
}

function androidAsIos(device: unknown): unknown {
  if (!device || typeof device !== "object") return device;
  return (device as { system?: unknown }).system === "android"
    ? { ...device, system: "ios" }
    : device;
}

/**
 * A device as an older view reads it, which knows no switches: the narrower
 * kind the saved list keeps (`narrowedKind`), so it never offers a computer
 * whose control is off as one that controls, nor one whose take work is off
 * as one that runs work.
 */
function withNarrowedKind(device: unknown): unknown {
  if (!device || typeof device !== "object" || !("abilities" in device)) return device;
  const { kind, abilities } = device as { kind?: unknown; abilities?: DeviceAbilities };
  if ((kind !== "mac" && kind !== "work" && kind !== "view") || !abilities) return device;
  return {
    ...device,
    kind: narrowedKind(kind, { control: abilities.control.on, work: abilities.work.on }),
  };
}

/** The browsers list's answer or push, for a view that cannot read the device a browser is open from. */
function browsersRead(channel: string, unread: readonly string[]): boolean {
  return channel.startsWith("inf:browsers") && unread.includes(BROWSER_CALLER_UNREAD);
}

/** A device list's answer or push, or a device's, holding a field or a system word the view cannot read. */
function devicesRead(channel: string, unread: readonly string[]): boolean {
  return (
    channel.startsWith("inf:devices") &&
    (unread.includes(ANDROID_UNREAD) ||
      unread.includes(POLICY_FIXED_UNREAD) ||
      DEVICE_FIELDS.some((field) => unread.includes(field)))
  );
}

/**
 * The integrations view as a view without `google-accounts` reads it: the
 * first Google account's row alone, no Google chip while that row stands
 * (as before several accounts), and no held sign-in of another account.
 */
function firstGoogleOnly<
  T extends { integrations: object[]; addable?: object[]; otherAccount?: object },
>(listed: T): T {
  const kindOf = (entry: object) => (entry as { kind?: unknown }).kind;
  const idOf = (entry: object) => (entry as { id?: unknown }).id;
  const integrations = listed.integrations.filter(
    (row) => kindOf(row) !== "google" || idOf(row) === FIRST_GOOGLE,
  );
  const firstStands = integrations.some((row) => idOf(row) === FIRST_GOOGLE);
  const { otherAccount: _held, ...rest } = listed;
  return {
    ...rest,
    integrations,
    ...(listed.addable
      ? {
          addable: listed.addable.filter((entry) => !firstStands || kindOf(entry) !== "google"),
        }
      : {}),
  } as T;
}

/**
 * The integrations view as a view from before a kind reads it: no row and no
 * chip of that kind, since its strict view knows no such kind and could not
 * set one up.
 */
function withoutKind<T extends { integrations: object[]; addable?: object[] }>(
  listed: T,
  kind: IntegrationKind,
): T {
  const other = (entry: object) => (entry as { kind?: unknown }).kind !== kind;
  return {
    ...listed,
    integrations: listed.integrations.filter(other),
    ...(listed.addable ? { addable: listed.addable.filter(other) } : {}),
  };
}

function integrationRowsRead(channel: string, unread: readonly string[]): boolean {
  return (
    (channel === "inf:integrations" || channel.startsWith("inf:integrations:")) &&
    (unread.includes(GOOGLE_ACCOUNTS_UNREAD) ||
      unread.includes(DISCORD_UNREAD) ||
      unread.includes(PANEL_OFFERS_UNREAD) ||
      unread.includes("runsRevision") ||
      unread.includes("runsAt") ||
      unread.includes("outOfCredits") ||
      INTEGRATION_USE_ON_FIELDS.some((field) => unread.includes(field)) ||
      unread.includes("signInAttempt") ||
      unread.includes("signInTokenHost"))
  );
}

function without(appearance: unknown, unread: readonly string[]): unknown {
  if (!appearance || typeof appearance !== "object") return appearance;
  return Object.fromEntries(
    Object.entries(appearance as Record<string, unknown>).filter(([key]) => !unread.includes(key)),
  );
}

/** The answers that carry own themes outside the look: the own list, a joined one and the themes worked out. */
const THEME_LIST_CHANNELS: ReadonlySet<string> = new Set([
  "inf:settings:own-list:get",
  "inf:settings:own-list:set",
  "inf:settings:own-list:remove",
  "inf:settings:own-list:join",
  "inf:settings:own-themes:get",
]);

function withoutThemeLooks(value: object): object {
  const list = "list" in value ? value.list : undefined;
  if (list && typeof list === "object") return { ...value, list: withoutThemeLooks(list) };
  return "themes" in value && Array.isArray(value.themes)
    ? { ...value, themes: value.themes.map((theme) => without(theme, ["look"])) }
    : value;
}

/**
 * The look a view reads: without the choices it cannot read, 100 for a size
 * below 100 it does not know, and no crew grouping, by computer, for a none it
 * does not know.
 */
function appearanceFor(appearance: unknown, unread: readonly string[]): unknown {
  const read = without(appearance, unread);
  if (!read || typeof read !== "object") return read;
  const kept =
    unread.includes(THEME_LOOKS_UNREAD) &&
    "ownColorThemes" in read &&
    Array.isArray(read.ownColorThemes)
      ? {
          ...read,
          ownColorThemes: read.ownColorThemes.map((theme: unknown) => without(theme, ["look"])),
        }
      : read;
  const { size, crewGrouping } = kept as { size?: unknown; crewGrouping?: unknown };
  const sized =
    unread.includes(SIZES_BELOW_100) && typeof size === "number" && size < 100
      ? { ...kept, size: 100 }
      : kept;
  if (!unread.includes(CREW_GROUPING_NONE_UNREAD) || crewGrouping !== "none") return sized;
  const { crewGrouping: _none, ...grouped } = sized as Record<string, unknown>;
  return grouped;
}

export const FSEVENTSD_RESOURCE_READING = contractChange("fseventsd-resource-reading");
export const FSEVENTSD_AUTO_RESTART = contractChange("fseventsd-auto-restart");

function withoutFseventsdAction<T>(actions: T, ops: readonly string[]): T {
  if (!Array.isArray(actions)) return actions;
  return actions.filter((action) => !ops.includes(action?.effect?.op)) as T;
}

function unreadFseventsdOps(reads: CardReads): string[] {
  if (!reads.fseventsd)
    return [FSEVENTSD_RESTART_OP, FSEVENTSD_AUTO_RESTART_OP, FSEVENTSD_AUTO_OFF_OP];
  return reads.fseventsdAutomatic ? [] : [FSEVENTSD_AUTO_RESTART_OP, FSEVENTSD_AUTO_OFF_OP];
}

/** Which added card fields a view's card decoder reads. */
export type CardReads = {
  updates: boolean;
  ended: boolean;
  /** Whether the view reads a card the app ended (`CARD_ENDED_BY_APP`). */
  endedByApp?: boolean;
  annotations: boolean;
  files: boolean;
  /** Whether the view reads a card file's origin (`MERGE_CARD_FILES`). */
  fileOrigins: boolean;
  /** Whether the view reads what a card file's bytes said it is (`CARD_FILE_KIND`). */
  fileKinds?: boolean;
  through: boolean;
  /** Whether the view reads a captain's line marked `voice` (`CARD_VOICE_PRESSES`). */
  throughVoice?: boolean;
  skipped: boolean;
  /** Whether the view reads a note's place and page (`card-note-places.md`). */
  places: boolean;
  /** A card's declared live reads and views (`CARD_LIVE_READS`). */
  liveReads: boolean;
  /** A card answered by the crewmate that asked (`CARD_ANSWERED_BY_CREWMATE`). */
  answeredByCrewmate: boolean;
  /** A captain's line's pictures (`SENT_PICTURES`). */
  sent: boolean;
  /** A captain's line's text files and their own words (`SENT_FILES`). */
  sentFiles?: boolean;
  /** A thread line's fact beside its English (`THREAD_LINE_SAID`). */
  lineSaid?: boolean;
  /** A change link's fact beside its English label (`REVISION_LINK_SAID`). */
  revisionSaid?: boolean;
  /** Whether the view leaves out its own steps lead for a body holding the host's (`PLAN_STEPS_IN_BODY`). */
  planSteps?: boolean;
  fseventsd?: boolean;
  /** Whether the view reads the automatic restart's op (`fseventsd-auto-restart.md`). */
  fseventsdAutomatic?: boolean;
  /** Whether the view reads `kind: "replied"` and `cardId` on `Card.asked` (`CARD_ASKED_REPLIED`). */
  askedReplied?: boolean;
  modelEffort?: boolean;
  /** Whether the view reads `appNote` on Infinitary's own notes (`CARD_APP_NOTE`). */
  appNote?: boolean;
};

function askedFor(asked: unknown, readsAskedReplied: boolean): unknown {
  if (readsAskedReplied || !asked || typeof asked !== "object") return asked;
  const { cardId: _cardId, ...rest } = asked as Record<string, unknown>;
  if (rest.kind !== "replied") return rest;
  const { kind: _kind, card: _card, ...plain } = rest;
  return plain;
}

/**
 * An older view reads who ended a card as a closed set and draws only the
 * card's line, so a card the app ended reaches it as the first mate's.
 */
function endedFor(ended: unknown, reads: CardReads): unknown {
  if (reads.endedByApp || (ended as { by?: unknown } | undefined)?.by !== "host") return ended;
  const { note: _note, ...plain } = ended as Record<string, unknown>;
  return { ...plain, by: "firstmate" };
}

/**
 * Keep old desktop strict card decoders working: a snapshot leaves out each
 * added field the view does not read. Phones already ignore optional JSON fields.
 */
export function legacyCardSnapshot(value: unknown, reads: CardReads): unknown {
  if (!Array.isArray(value) || readsEveryCardField(reads)) return value;
  return value.map(
    ({
      currentUpdateId,
      currentUpdateSeen,
      ended,
      files,
      reads: live,
      sql,
      answeredBy,
      modelEffort,
      actions,
      asked,
      appNote,
      ...card
    }) => ({
      ...card,
      ...(reads.appNote && appNote !== undefined ? { appNote } : {}),
      ...(reads.modelEffort && modelEffort !== undefined ? { modelEffort } : {}),
      ...(asked !== undefined ? { asked: askedFor(asked, reads.askedReplied === true) } : {}),
      ...(!reads.planSteps && typeof card.body === "string"
        ? { body: withoutPlanStepsPanel(card.body) }
        : {}),
      actions: withoutFseventsdAction(actions, unreadFseventsdOps(reads)),
      ...(reads.updates ? { currentUpdateId, currentUpdateSeen } : {}),
      ...(reads.ended ? { ended: endedFor(ended, reads) } : {}),
      ...(reads.files && files
        ? {
            files: (files as { origin?: unknown; kind?: unknown }[]).map(
              ({ origin, kind, ...file }) => ({
                ...file,
                ...(reads.fileOrigins && origin !== undefined ? { origin } : {}),
                ...(reads.fileKinds && kind !== undefined ? { kind } : {}),
              }),
            ),
          }
        : {}),
      ...(reads.liveReads && live ? { reads: live } : {}),
      ...(reads.liveReads && sql ? { sql } : {}),
      // Such a view draws the card as before, with no reply row: it would put a
      // plain field beside a secret's masked one, whoever answers.
      ...(answeredBy &&
      (reads.answeredByCrewmate ||
        (answeredBy !== "crewmate" && !secretKeepFields({ ...card, actions })))
        ? { answeredBy }
        : {}),
    }),
  );
}

function readsEveryCardField(reads: CardReads): boolean {
  return (
    reads.updates &&
    reads.ended &&
    reads.endedByApp === true &&
    reads.files &&
    reads.fileOrigins &&
    reads.fileKinds === true &&
    reads.liveReads &&
    reads.answeredByCrewmate &&
    reads.planSteps === true &&
    reads.fseventsd === true &&
    reads.fseventsdAutomatic === true &&
    reads.askedReplied === true &&
    reads.modelEffort === true &&
    reads.appNote === true
  );
}

/**
 * Every channel a view may ask, or hears, whose answer carries card lines:
 * an older desktop reads each line strictly, so it gets them without who
 * wrote them.
 */
export const THREAD_CHANNELS = new Set([
  "inf:cards:show",
  "inf:cards:thread",
  "inf:cards:past",
  "inf:cards:show-past",
  "inf:cards:reply",
]);

function readsEveryLineField(reads: CardReads, sharedCards: boolean): boolean {
  return (
    sharedCards &&
    reads.annotations &&
    reads.through &&
    reads.throughVoice === true &&
    reads.skipped &&
    reads.places &&
    reads.sent &&
    reads.sentFiles === true &&
    reads.lineSaid === true &&
    reads.revisionSaid === true
  );
}

/** An answer or push on `channel` with each card line as this view reads it. */
export function threadAnswerFor(
  channel: string,
  value: unknown,
  reads: CardReads,
  sharedCards: boolean,
): unknown {
  if (!THREAD_CHANNELS.has(channel) || readsEveryLineField(reads, sharedCards)) return value;
  return threadLinesFor(value, {
    sharing: sharedCards,
    annotations: reads.annotations,
    through: reads.through,
    throughVoice: reads.throughVoice === true,
    skipped: reads.skipped,
    places: reads.places,
    sent: reads.sent,
    sentFiles: reads.sentFiles === true,
    said: reads.lineSaid === true,
    revisionSaid: reads.revisionSaid === true,
  });
}

export function cardPushFor(
  entry: JournalEntry,
  spelling: Spelling,
  reads: CardReads,
  sharedCards = true,
  actionReads: ActionReads = { taskAllow: true, keepGoing: true },
  unread: readonly string[] = [],
): string {
  const spelled = lookPushFor(entry, spelling, unread);
  const text = entry.channel.startsWith("inf:cards")
    ? frameWithoutUnreadActions(spelled, actionReads)
    : spelled;
  if (!readsEveryLineField(reads, sharedCards) && THREAD_CHANNELS.has(entry.channel)) {
    const frame = JSON.parse(text);
    const payload = threadAnswerFor(entry.channel, frame.payload, reads, sharedCards);
    return JSON.stringify({
      ...frame,
      payload: reads.fileKinds ? payload : withoutFileKinds(payload),
    });
  }
  if (!readsEveryCardField(reads) && entry.channel === "inf:cards") {
    const frame = JSON.parse(text);
    return JSON.stringify({ ...frame, payload: legacyCardSnapshot(frame.payload, reads) });
  }
  if (reads.fileKinds || !carriesFileKinds(entry.channel) || !text.includes('"kind"')) return text;
  const frame = JSON.parse(text);
  return JSON.stringify({ ...frame, payload: withoutFileKinds(frame.payload) });
}

/** What a card file's bytes said it is (`card-file-kind.md`). */
export const CARD_FILE_KIND = contractChange("card-file-kind");

/**
 * The requests and pushes whose answers may hold a card's files: a card, a
 * past card, or a task's cards in its detail read for its Files tab.
 */
export function carriesFileKinds(channel: string): boolean {
  return channel.startsWith("inf:cards") || channel.startsWith("inf:tasks");
}

const isCardFile = (value: Record<string, unknown>): boolean =>
  typeof value.id === "string" &&
  typeof value.sha256 === "string" &&
  typeof value.path === "string" &&
  typeof value.bytes === "number";

/**
 * A value as a view without `card-file-kind` reads it: every card file in
 * it without its `kind`, which such a view's strict card file schema
 * refuses, wherever the file sits - a card, a past card, a task's cards.
 * Anything without one comes back as the same value.
 */
export function withoutFileKinds(value: unknown): unknown {
  if (Array.isArray(value)) {
    const items = value.map(withoutFileKinds);
    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if ("kind" in record && isCardFile(record)) {
    const { kind: _kind, ...file } = record;
    return file;
  }
  let changed = false;
  const entries = Object.entries(record).map(([field, inner]) => {
    const read = withoutFileKinds(inner);
    if (read !== inner) changed = true;
    return [field, read] as const;
  });
  return changed ? Object.fromEntries(entries) : value;
}

/** What `unreadLook` names for a view that reads one code-host sign-in per host. */
export const FORGE_ACCOUNTS_UNREAD = "forgeAccounts";

/**
 * Each host's first account's row alone, the one a view from before several
 * accounts would have read: the row whose key is its host, else the oldest.
 */
function firstAccountRows(rows: readonly unknown[]): unknown[] {
  const first = new Map<string, { row: unknown; first: boolean; since: number }>();
  for (const row of rows) {
    const read = row as { host?: unknown; key?: unknown; since?: unknown };
    if (typeof read.host !== "string") continue;
    const isFirst = read.key === undefined || read.key === read.host;
    const since = typeof read.since === "number" ? read.since : 0;
    const held = first.get(read.host);
    if (!held || (isFirst && !held.first) || (isFirst === held.first && since < held.since))
      first.set(read.host, { row, first: isFirst, since });
  }
  return rows.filter((row) => [...first.values()].some((held) => held.row === row));
}

/** A look pushed to a view, without the choices it cannot read (`lookFor`). */
function lookPushFor(entry: JournalEntry, spelling: Spelling, unread: readonly string[]): string {
  const spelled = pushFrameIn(entry, spelling);
  const looks =
    entry.channel === "inf:forges" ||
    entry.channel === "inf:shell:preferences" ||
    entry.channel === "inf:plugins:personal" ||
    ADDRESS_CHANNELS.has(entry.channel) ||
    integrationRowsRead(entry.channel, unread) ||
    browsersRead(entry.channel, unread) ||
    devicesRead(entry.channel, unread);
  if (unread.length === 0 || !looks) return spelled;
  const frame = JSON.parse(spelled);
  return JSON.stringify({ ...frame, payload: lookFor(entry.channel, frame.payload, unread) });
}

/** Decision models from any signed-in provider (`decision-providers.md`). */
export const DECISION_PROVIDERS = contractChange("decision-providers");
/** A provider's decision model asked one test question on a pick (`decision-checks.md`). */
export const DECISION_CHECKS = contractChange("decision-checks");
/** A Gemini decision model beside Jev (`gemini-decision-model.md`). */
export const DECISION_GEMINI = contractChange("gemini-decision-model");
/** A last answer that names its use and every answer of its call (`decision-last-use.md`). */
export const DECISION_LAST_USE = contractChange("decision-last-use");
/** Every decision provider, ready or locked, with its model count (`decision-catalog.md`). */
export const DECISION_CATALOG = contractChange("decision-catalog");
/** The answers that carry the Decisions view, which an older view reads strictly. */
const DECISIONS_CHANNELS = new Set([
  "inf:settings:decisions",
  "inf:settings:decisions:set",
  "inf:decisions:key:set",
  "inf:decisions:key:remove",
  "inf:decisions:use:set",
]);

/** The Decisions view as a view from before `decision-catalog`, `decision-checks`, `decision-providers` or `decision-last-use` reads it. */
export function decisionsFor(
  channel: string,
  value: unknown,
  changes: readonly string[] | null | undefined,
): unknown {
  if (!DECISIONS_CHANNELS.has(channel)) return value;
  const listed = listsChange(changes, DECISION_CATALOG)
    ? (value as DecisionsView)
    : decisionsViewBeforeCatalog(value as DecisionsView);
  const gemini = listsChange(changes, DECISION_GEMINI) ? listed : decisionsViewBeforeGemini(listed);
  const known = listsChange(changes, DECISION_LAST_USE)
    ? gemini
    : decisionsViewBeforeLastUse(gemini);
  if (listsChange(changes, DECISION_CHECKS)) return known;
  const checked = decisionsViewBeforeChecks(known);
  return listsChange(changes, DECISION_PROVIDERS) ? checked : decisionsViewBeforeProviders(checked);
}
