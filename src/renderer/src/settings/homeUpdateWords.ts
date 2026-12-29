import type { HomeFollower, HomeUpdate } from "@shared/homeUpdate";
import { formatList, formatNumber, formatTime } from "@shared/i18n/format";
import * as m from "@shared/i18n/messages.generated";
import { updateChannelSchema } from "@shared/update";
import {
  UPDATE_CHANNEL_NAMES,
  UPDATE_NOTICES,
  UPDATE_STEP_WORDS,
  UPDATE_WORDS,
} from "@shared/updateWords";
import { UPDATE_SAVE_LIMIT_MS } from "@shared/workUpdate";

/**
 * What the first mate's computer's update row says on a Mac that controls it
 * (docs/view.md, "Updating the first mate's computer"), from the home's own
 * answer. The phone says the same from the same answer (`PhoneHomeUpdate.swift`).
 */

/** The steps during which the update moves on by itself, so the row reads again. */
export function homeUpdateUnderWay(update: HomeUpdate | null): boolean {
  return (
    update !== null &&
    ["starting", "downloading", "saving", "restarting", "resuming"].includes(update.step)
  );
}

/** The steps after which the home quits to replace its copy: an unanswered read is the restart. */
export function homeUpdateAboutToRestart(update: HomeUpdate | null): boolean {
  return update?.step === "saving" || update?.step === "restarting";
}

/** Update starts the offered version: a newer one is offered, or the last try failed and it still is. */
export function homeUpdateOffersUpdate(update: HomeUpdate | null): boolean {
  return update?.offered != null && (update.step === "offered" || update.step === "failed");
}

/** The row's line: where the home's update stands; a step this version does not know shows the version. */
export function homeUpdateLine(update: HomeUpdate, name: string): string {
  const current = m.viewHomeUpdateCurrent({ version: update.version });
  switch (update.step) {
    case "offered": {
      if (!update.offered) return current;
      return UPDATE_NOTICES.available(update.offered);
    }
    case "elsewhere":
      return update.problem ?? current;
    case "starting":
      return m.viewHomeUpdateStarting({ name });
    case "downloading":
      return update.offered
        ? m.viewHomeUpdateDownloading({ name, version: update.offered })
        : m.viewHomeUpdateStarting({ name });
    case "saving": {
      return [
        m.viewHomeUpdateSaving({ name }),
        update.waitingFor.length > 0
          ? m.settingsHomeUpdateWaitingCount({ count: update.waitingFor.length })
          : null,
        update.until !== undefined
          ? m.devicesUpdateSavingUntil({
              time: formatTime(update.until, { hour: "numeric", minute: "2-digit" }),
            })
          : null,
      ]
        .filter((line) => line !== null)
        .join(" ");
    }
    case "restarting":
      return m.viewHomeUpdateRestarting({ name });
    case "resuming":
      return m.viewHomeUpdateResuming({ name });
    case "failed": {
      const failed = m.viewHomeUpdateFailed({ name });
      return update.problem ? `${failed} ${update.problem}` : failed;
    }
    case "current":
      return current;
    default:
      return update.version;
  }
}

/** Whose background jobs the restart would stop, as the hidden list names them. */
export type HomeUpdateJobsBy = { task: string; jobs: number }[];

/** The steps from which a computer gets the home's next version with nobody at it. */
const FOLLOWS_BY_ITSELF = ["same", "behind", "getting", "waiting", "restarting", "away"];

const followsByItself = (follower: HomeFollower) =>
  FOLLOWS_BY_ITSELF.includes(follower.step) && follower.byHand !== true;

/**
 * What Update confirms against: the open lines stay short however much runs
 * there - how many tasks finish what they are running first, how many
 * background jobs stop, the computers that follow, and that nothing undoes
 * it from here - and the names wait in `list`, shown on demand. A home from
 * before `jobsBy` names no jobs, only their count.
 */
export function homeUpdateConfirm(
  update: HomeUpdate,
  name: string,
): {
  title: string;
  lines: string[];
  list: { tasks: string[]; jobsBy: HomeUpdateJobsBy } | null;
} {
  const tasks = update.stops.tasks;
  const lines = [
    tasks.length > 0
      ? m.settingsHomeUpdateStopsTasks({
          count: tasks.length,
          minutes: formatNumber(UPDATE_SAVE_LIMIT_MS / 60_000),
        })
      : m.viewHomeUpdateConfirmNoTasks(),
  ];
  if (update.stops.jobs > 0)
    lines.push(m.settingsHomeUpdateStopsJobs({ count: update.stops.jobs }));
  // One that needs a person says so in its own row instead.
  const follow = (update.followers ?? []).filter(followsByItself).map((follower) => follower.name);
  if (follow.length > 0)
    lines.push(
      m.settingsHomeUpdateConfirmFollowers({
        count: follow.length,
        names: formatList(follow),
      }),
    );
  lines.push(m.viewHomeUpdateConfirmNoUndo({ name }));
  const jobsBy = update.stops.jobsBy ?? [];
  return {
    title: m.viewHomeUpdateConfirmTitle({ name, version: update.offered ?? update.version }),
    lines,
    list: tasks.length > 0 || jobsBy.length > 0 ? { tasks, jobsBy } : null,
  };
}

/** Where the window stands with the first mate's computer as the row draws it. */
export type HomeUpdateFacts = {
  /** The first mate's computer's own name. */
  name: string;
  /** This window hears that computer now. */
  inReach: boolean;
  /** That computer answers a check from here (`home-update-check`). */
  checks: boolean;
  /** A pressed Check for updates is reading there. */
  checking: boolean;
  /** The last pressed check did not reach the release source. */
  checkFailed: boolean;
  now: number;
};

export type HomeUpdateButtons = {
  /** Check for updates, ghost beside Update, outlined alone; absent where that computer cannot check from here. */
  check: { label: string; disabled: boolean; beside: boolean } | null;
  /** The step's primary button: Update or Try again, which ask first, or Update later while work saves. */
  primary: { label: string; action: "arm" | "later" } | null;
};

export type HomeUpdateView = HomeUpdateButtons & {
  line: string;
  tone: "plain" | "warn" | "danger" | "muted";
  /** How far a download is, for the bar under the line. */
  percent?: number;
};

/**
 * What the first mate's computer's row says and offers (docs/view.md,
 * "Updating the first mate's computer"; INF-14651's plan): its state line
 * and the buttons on its title line, Check for updates beside a filled
 * Update. Out of reach nothing is offered; a computer too old to check
 * from here says its own last check and keeps Update.
 */
export function homeUpdateView(update: HomeUpdate, facts: HomeUpdateFacts): HomeUpdateView {
  const { name } = facts;
  if (!facts.inReach)
    return {
      line: m.settingsHomeUpdateOutOfReach({ name }),
      tone: "muted",
      check: facts.checks ? { label: UPDATE_WORDS.check, disabled: true, beside: false } : null,
      primary: null,
    };
  const offers = homeUpdateOffersUpdate(update);
  const checked =
    update.checkedAt === undefined ? null : UPDATE_STEP_WORDS.checked(update.checkedAt, facts.now);
  const check = facts.checks
    ? {
        label: facts.checking ? UPDATE_WORDS.checkingButton : UPDATE_WORDS.check,
        disabled: facts.checking,
        beside: offers,
      }
    : null;
  const words = (...parts: (string | null)[]) => parts.filter(Boolean).join(" ");
  const tooOld = facts.checks ? null : m.settingsHomeUpdateChecksLater({ name });
  if (update.step === "offered" && update.offered) {
    const found = facts.checkFailed
      ? words(
          m.settingsHomeUpdateCheckFailed({ name }),
          UPDATE_NOTICES.stillAvailable(update.offered),
        )
      : facts.checks
        ? words(UPDATE_NOTICES.available(update.offered), checked)
        : m.settingsHomeUpdateOwnCheck({ name, version: update.offered });
    return {
      line: words(found, facts.checks ? m.settingsHomeUpdateSavesThere() : tooOld),
      tone: "plain",
      check,
      primary: { label: m.viewHomeUpdateButton({ name }), action: "arm" },
    };
  }
  if (update.step === "current") {
    const known = homeChannel(update.channel);
    const channel = known
      ? UPDATE_NOTICES.latest(known)
      : m.viewHomeUpdateCurrent({ version: update.version });
    return {
      line: facts.checkFailed
        ? m.settingsHomeUpdateCheckFailed({ name })
        : words(channel, facts.checks ? checked : tooOld),
      tone: facts.checkFailed ? "warn" : "plain",
      check,
      primary: null,
    };
  }
  if (update.step === "elsewhere")
    return {
      line: words(homeUpdateLine(update, name), checked),
      tone: "plain",
      check,
      primary: null,
    };
  if (update.step === "failed")
    return {
      line: homeUpdateLine(update, name),
      tone: "danger",
      check,
      primary: offers ? { label: m.viewHomeUpdateTryAgain(), action: "arm" } : null,
    };
  return {
    line: homeUpdateLine(update, name),
    tone: "plain",
    check: null,
    primary: update.step === "saving" ? { label: m.viewHomeUpdateLater(), action: "later" } : null,
    ...(update.step === "downloading" && update.percent !== undefined
      ? { percent: update.percent }
      : {}),
  };
}

/** A following computer's line, its tone and the one button it may offer. */
export type HomeFollowerView = {
  line: string;
  tone: "ok" | "idle" | "warn" | "danger";
  percent?: number;
  button: { label: string; action: "restart" | "retry" | "devices" } | null;
};

/**
 * What the row says of each computer that follows the first mate's
 * computer (INF-14651's plan, the captain's pick "A row for every computer,
 * with its version and progress"): the view's own computer offers Restart
 * once it has the version, and Try again after it failed; a computer that
 * needs a person opens Settings → Devices, where its Update is.
 */
export function homeFollowerView(
  follower: HomeFollower,
  update: HomeUpdate,
  facts: Pick<HomeUpdateFacts, "name" | "inReach"> & {
    /** Drawn on the first mate's own window, which names its computer as this computer. */
    here?: boolean;
  },
): HomeFollowerView {
  const { name } = facts;
  const here = facts.here === true;
  const version = update.version;
  if (follower.step === "asks")
    return {
      line: m.settingsHomeFollowerAsks(),
      tone: "warn",
      button: { label: m.settingsHomeFollowerOpenDevices(), action: "devices" },
    };
  if (!facts.inReach)
    return { line: m.settingsHomeFollowerOutOfReach({ name }), tone: "idle", button: null };
  switch (follower.step) {
    case "same":
      if (!homeUpdateOffersUpdate(update) && !homeUpdateUnderWay(update))
        return { line: m.settingsHomeFollowerSame(), tone: "ok", button: null };
      return follower.byHand
        ? {
            line: here
              ? m.settingsHomeFollowerByHandHere()
              : m.settingsHomeFollowerByHand({ name }),
            tone: "warn",
            button: { label: m.settingsHomeFollowerOpenDevices(), action: "devices" },
          }
        : {
            line: here ? m.settingsHomeFollowerAfterHere() : m.settingsHomeFollowerAfter({ name }),
            tone: "idle",
            button: null,
          };
    case "behind":
      return { line: m.settingsHomeFollowerBehind({ version }), tone: "ok", button: null };
    case "getting":
      return {
        line: here
          ? m.settingsHomeFollowerGettingHere({
              version,
              percent: formatNumber(Math.floor(follower.percent ?? 0)),
            })
          : m.settingsHomeFollowerGetting({
              version,
              name,
              percent: formatNumber(Math.floor(follower.percent ?? 0)),
            }),
        tone: "ok",
        percent: follower.percent ?? 0,
        button: null,
      };
    case "waiting":
      return follower.asker
        ? {
            line: m.settingsHomeFollowerWaitingHere({ version }),
            tone: "ok",
            button: {
              label: m.settingsHomeFollowerRestart({ name: follower.name }),
              action: "restart",
            },
          }
        : { line: m.settingsHomeFollowerWaiting({ version }), tone: "ok", button: null };
    case "restarting":
      return { line: m.settingsHomeFollowerRestarting({ version }), tone: "ok", button: null };
    case "cannot":
      return {
        line: [m.settingsHomeFollowerCannot(), follower.problem].filter(Boolean).join(" "),
        tone: "warn",
        button: follower.asker
          ? null
          : { label: m.settingsHomeFollowerOpenDevices(), action: "devices" },
      };
    case "failed":
      return {
        line: [m.settingsHomeFollowerFailed({ version }), follower.problem]
          .filter(Boolean)
          .join(" "),
        tone: "danger",
        button: follower.asker
          ? { label: m.viewHomeUpdateTryAgain(), action: "retry" }
          : { label: m.settingsHomeFollowerOpenDevices(), action: "devices" },
      };
    case "newer":
      return {
        line: here ? m.settingsHomeFollowerNewerHere() : m.settingsHomeFollowerNewer({ name }),
        tone: "warn",
        button: null,
      };
    case "away":
      return { line: m.settingsHomeFollowerAway(), tone: "idle", button: null };
    default:
      return { line: follower.version ?? "", tone: "idle", button: null };
  }
}

/** Whether this window's own computer needs the person: what the top-right notice shows beside that computer's update. */
export function hereNeedsYou(update: HomeUpdate | null): HomeFollower | null {
  const here = update?.followers?.find((follower) => follower.asker);
  return here && ["waiting", "failed", "cannot"].includes(here.step) ? here : null;
}

/** Whether the top-right notice shows anything: that computer's update, or this computer's own step that needs the person. */
export function homeNoticeParts(
  update: HomeUpdate | null,
  inReach: boolean,
): { home: boolean; here: HomeFollower | null } {
  if (!update || !inReach) return { home: false, here: null };
  return {
    home:
      homeUpdateOffersUpdate(update) || homeUpdateUnderWay(update) || update.step === "elsewhere",
    here: hereNeedsYou(update),
  };
}

/** A channel the home names, read as one this version knows; null for another. */
export function homeChannel(channel: string): "stable" | "alpha" | null {
  const known = updateChannelSchema.safeParse(channel);
  return known.success ? known.data : null;
}

/** The Update channel row's name for a channel the home names, or its own word for one this version does not know. */
export function homeChannelName(channel: string): string {
  const known = homeChannel(channel);
  return known ? UPDATE_CHANNEL_NAMES[known] : channel;
}
