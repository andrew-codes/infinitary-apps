import { currentDirection, inLanguage } from "./i18n/current.ts";
import { SOURCE_LANGUAGE } from "./i18n/languages.ts";
import * as m from "./i18n/messages.generated.ts";
import { feedRelativeAge, relativeAge } from "./relativeAge.ts";
import { isAlphaVersion } from "./semver.ts";

export const UPDATE_WORDS = {
  get channel() {
    return m.settingsPolicyUpdateChannel();
  },
  get restart() {
    return m.updateAndRestart();
  },
  get ready() {
    return m.updateRestart();
  },
  get release() {
    return m.updateViewRelease();
  },
  get downloading() {
    return m.updateDownloadingButton();
  },
  get installing() {
    return m.updateInstallingButton();
  },
  get progress() {
    return m.updateDownloadProgress();
  },
  get check() {
    return m.commandUpdatesCheck();
  },
  /** The next step after a failed check or a failed install that can pass on a retry. */
  get retry() {
    return m.viewHomeUpdateTryAgain();
  },
  /** The main step once the app cannot update this copy itself. */
  get releasesPage() {
    return m.updateReleasesPage();
  },
  get copy() {
    return m.settingsDevicesPanelCopyCommand();
  },
  get copied() {
    return m.settingsDevicesCopied();
  },
  get checkingButton() {
    return m.updateCheckingButton();
  },
  get checking() {
    return m.updateChecking();
  },
  get later() {
    return m.commandUpdatesLater();
  },
  get saving() {
    return m.updateSavingButton();
  },
  get updating() {
    return m.updateUpdatingButton();
  },
};

/**
 * The sentences an update status, an install's answer and the window's own
 * state carry (docs/i18n/update-words.md). They travel in English whatever
 * the process speaks, since code compares two of them (`checkFailed`,
 * `unknownInstallation`) and a status can outlive a language change or come
 * from a program that speaks another language. `updateWorded` words them
 * where a person reads them.
 */
const CARRIED = {
  installation: m.updateNotFromImage,
  unknownInstallation: m.updateUnknownInstallation,
  unwritable: m.updateUnwritable,
  macTooOld: m.updateMacTooOld,
  notInApplications: m.updateMacNotInApplications,
  staged: m.updateNotRestarted,
  checkFailed: m.updateCheckFailed,
  /** A failed channel change, the one problem the Update channel row shows. */
  channelFailed: m.updateChannelFailed,
  unconfirmed: m.updateUnconfirmed,
  later: m.updateLater,
};

const carried = (name: keyof typeof CARRIED): string => inLanguage(SOURCE_LANGUAGE, CARRIED[name]);

export const UPDATE_PROBLEMS = {
  installation: carried("installation"),
  unknownInstallation: carried("unknownInstallation"),
  unwritable: carried("unwritable"),
  macTooOld: carried("macTooOld"),
  notInApplications: carried("notInApplications"),
  staged: carried("staged"),
  checkFailed: carried("checkFailed"),
  channelFailed: carried("channelFailed"),
  unconfirmed: carried("unconfirmed"),
};

/**
 * What Update later answers when it let an update go (docs/alpha.md,
 * "Saving work before an update"): nothing went wrong.
 */
export const UPDATE_LATER = carried("later");

const WORDED = new Map(
  Object.values(CARRIED).map((word) => [inLanguage(SOURCE_LANGUAGE, word), word]),
);

/** A carried sentence in the language spoken now; any other was worded where it was written and stays. */
export function updateWorded(said: string): string {
  return WORDED.get(said)?.() ?? said;
}

/**
 * How a crewmate's turn an update stopped opens again, naming the computer
 * that was updated when it is not this one (docs/alpha.md, "Saving work
 * before an update"); a scripted stand-in recognizes it by it.
 */
export function updateResumedWords(computer?: string): string {
  // i18n-exempt: served only to the crewmate's model.
  return `Your last turn stopped part way while Infinitary${computer ? ` on ${computer}` : ""} was updated; it is back now.`;
}

/**
 * What a Windows copy says, once it opens again, of an update its hand-over
 * did not finish (docs/alpha.md, "Updates on Windows"): this copy was kept.
 */
export const WINDOWS_HAND_OVER_WORDS = {
  get shutdownTimeout() {
    return m.updateWindowsShutdownTimeout();
  },
  get installFailed() {
    return m.updateWindowsInstallFailed();
  },
  /** Said when the update could not put back the channel marker the kept copy followed. */
  get channelNotPutBack() {
    return m.updateWindowsChannelNotPutBack();
  },
  /** Shown by the hand-over itself when the copy it would open is missing or does not open. */
  noCopy: (page: string) => m.updateWindowsNoCopy({ page }),
};

/** The crew's work around this computer's own update, in the update notice and on the Version row. */
export const UPDATE_WORK_WORDS = {
  get saving() {
    return m.updateWorkSaving();
  },
  waitingFor: (task: string) => m.updateWorkWaitingFor({ task }),
  get updating() {
    return m.updateWorkUpdating();
  },
  resuming: (count: number) => m.updateWorkResuming({ count }),
};

/** Each channel's name, as the Update channel row and the up-to-date line say it. */
export const UPDATE_CHANNEL_NAMES = {
  get stable() {
    return m.updateChannelStable();
  },
  get alpha() {
    return m.updateChannelAlpha();
  },
};

/**
 * A version as Settings names it, with its channel in the reader's language:
 * "Stable 0.1.30", "Stabil 0.1.30". Every catalog language reads the channel
 * before the number, so the order is not a message of its own. After an
 * Arabic channel word, the bidirectional algorithm splits "0.1.30-alpha.4"
 * at its hyphen and shows "alpha.4-0.1.30", so a right-to-left language
 * isolates the number left to right.
 */
export function versionLabel(version: string): string {
  const channel = isAlphaVersion(version)
    ? UPDATE_CHANNEL_NAMES.alpha
    : UPDATE_CHANNEL_NAMES.stable;
  return `${channel} ${currentDirection() === "rtl" ? `\u2066${version}\u2069` : version}`;
}

/** What the last check found, in the update row and notice (docs/alpha.md "Update channels"). */
export const UPDATE_NOTICES = {
  get none() {
    return m.updateNoRelease();
  },
  get ahead() {
    return m.updateAhead();
  },
  latest: (channel: keyof typeof UPDATE_CHANNEL_NAMES) =>
    m.updateUpToDate({ channel: UPDATE_CHANNEL_NAMES[channel] }),
  available: (version: string) => m.updateAvailable({ version }),
  /** After a failed check or install: the version the last read found still installs. */
  stillAvailable: (version: string) => m.updateStillAvailable({ version }),
};

/**
 * The update row's and notice's words for each state of the ladder
 * (src/renderer/src/app/updateStep.ts), beside the step's button.
 */
export const UPDATE_STEP_WORDS = {
  /** When the release source last answered: "Checked just now.", "Checked 5m ago." in English. */
  checked: (at: number, now: number) =>
    relativeAge(at, now).unit === "now"
      ? m.updateCheckedNow()
      : m.updateChecked({ age: feedRelativeAge(at, now) }),
  get restarts() {
    return m.updateRestartsSaves();
  },
  get asksPassword() {
    return m.updateInstallAsksPassword();
  },
  get replaces() {
    return m.updateInstallReplaces();
  },
  get command() {
    return m.updateRunCommand();
  },
  downloading: (version: string) => m.updateDownloading({ version }),
  get ready() {
    return m.updateReady();
  },
};
