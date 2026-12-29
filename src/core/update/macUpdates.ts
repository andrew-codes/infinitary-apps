import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppFollowResult, FollowedInstallResult } from "@shared/appFollow";
import * as m from "@shared/i18n/messages.generated";
import { PolicyLocked } from "@shared/managedPolicy";
import { isAlphaVersion, isNewerVersion, isStableVersion } from "@shared/semver";
import { nothingNewerNotice, type UpdateChannel, type UpdateStatus } from "@shared/update";
import { UPDATE_LATER, UPDATE_PROBLEMS } from "@shared/updateWords";
import { appPathsFor } from "../paths";
import type { ActiveMark, ActiveMarks } from "./activeMark";
import { type ChannelPolicy, lockedChannel } from "./channelLock";
import type { MacInstallation } from "./macInstallation";
import {
  cleanUpdateError,
  MacUpdateNoAnswer,
  macUpdateFailure,
  macUpdateFailureWords,
  type UpdateFailureLine,
  type UpdateFailureRecord,
  updateFailureRecordAt,
} from "./macUpdateFailures";
import {
  readUpdateChannelMarker,
  readUpdateMarker,
  resolveUpdateChannel,
  UPDATE_CHANNEL_MARKER,
} from "./updateChannels";
import type { InstalledUpdateChecker, KnownUpdate } from "./updateChecker";
import { createUpdateSaving, type UpdateSaving } from "./updateWork";

/** Native effects live in main; channel, version and consent policy live here (INF-640). */
export type MacUpdateOffer = { version: string; releaseUrl: string };
/** A bounded explanation authored by the host, never a remote error's raw text. */
export class MacUpdateProblem extends Error {}
/** Native staging succeeded; a new channel must not replace this consented update on quit. */
export class MacUpdateReadyProblem extends MacUpdateProblem {}
export type MacUpdateDriver = {
  installation: MacInstallation;
  /**
   * Reads the channel's feed. A `mark` rides that read alone, never a
   * download, and the driver calls its `answered` once the feed was read
   * (`src/core/update/activeMark.ts`).
   */
  check: (channel: UpdateChannel, mark?: ActiveMark) => Promise<MacUpdateOffer | null>;
  /**
   * Reads one exact version's own published manifest, whatever channel
   * offers it (docs/view.md, "Following the home's version"): its offer
   * while it is newer than this copy, null when it is not published.
   */
  checkVersion?: (version: string) => Promise<MacUpdateOffer | null>;
  download: (
    offer: MacUpdateOffer,
    progress: (percent: number) => void,
    signal: AbortSignal,
  ) => Promise<void>;
  /**
   * After consent, download and the crew's saved work; owns native
   * signature verification and graceful shutdown, and throws
   * `MacUpdateNotStaged` when the native updater could not stage the
   * archive and `MacUpdateNoAnswer` when it never answered. It installs
   * `version` alone: the one staged already, or the one whose archive it
   * downloaded last, and refuses any other. `stillWanted` is asked before
   * native staging starts and again once staged, before shutdown; false
   * keeps the copy running and nothing quits. The install answers
   * `unstaged` when it was asked before staging, and `staged` once staged:
   * Squirrel applies a staged update at the next start, a later install of
   * that version quits with no staging, and one of another version stages
   * it in its place. After a staging that got no answer, another version is
   * refused with `MacUpdateNoAnswer` until a try of that same version is
   * answered or the app opens again. A release that quits never answers.
   */
  install: (version: string, stillWanted?: () => boolean) => Promise<void | MacInstallKept>;
};

/** Where an install that kept the copy running rests: nothing staged, or staged for the next start. */
export type MacInstallKept = "unstaged" | "staged";

export function saveMacUpdateChannel(dataRoot: string, channel: UpdateChannel): void {
  mkdirSync(dataRoot, { recursive: true });
  const path = join(dataRoot, UPDATE_CHANNEL_MARKER);
  const temporary = `${path}.tmp`;
  // Only a direct copy reaches this writer; Homebrew keeps its own channel and tap.
  writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, channel }), { mode: 0o600 });
  renameSync(temporary, path);
}

export function createMacUpdateChecker(options: {
  currentVersion: string;
  dataRoot: string;
  driver: MacUpdateDriver;
  releasesUrl: string;
  openExternal: (url: string) => void | Promise<void>;
  now?: () => number;
  /** Saves the crew's work before the copy is replaced (`createUpdateSaving`). */
  saving?: UpdateSaving;
  /** The daily and monthly mark an installed copy's feed read carries; absent, none. */
  activeMarks?: ActiveMarks;
  /**
   * This computer's administrator policy: a channel it locks is the one
   * read, over the saved choice, which stays saved for when no policy
   * locks it (docs/managed-policy.md, "The update channel").
   */
  policy?: ChannelPolicy;
  /** Where each failed try's own error is kept; absent, `logs/update-failures.jsonl` in `dataRoot`. */
  failures?: UpdateFailureRecord;
}): InstalledUpdateChecker {
  const now = options.now ?? Date.now;
  const failures =
    options.failures ??
    updateFailureRecordAt(appPathsFor(options.dataRoot).updateFailureRecordPath);
  const saving = options.saving ?? createUpdateSaving(undefined);
  // Adopting an existing subscription is independent of which app a person just copied.
  let channel =
    readUpdateMarker(options.dataRoot)?.channel ??
    resolveUpdateChannel(options.dataRoot, options.currentVersion);
  // Persist before any check: a promoted stable must not turn an alpha subscriber into stable.
  let saved = false;
  let generation = 0;
  let checkedAt: number | undefined;
  let checking: Promise<UpdateStatus> | undefined;
  /** A person pressed Check for updates for the read running now. */
  let loud = false;
  let download: AbortController | undefined;
  let phase: NonNullable<UpdateStatus["phase"]> = "idle";
  let percent: number | undefined;
  let problem: string | undefined;
  /**
   * A problem the app cannot fix on this copy (not writable, not in
   * Applications, an unsupported macOS): it stays for the rest of this run,
   * and Update and restart is withdrawn for it, so the releases page is the
   * way on.
   */
  let blocked: string | undefined;
  let offer: MacUpdateOffer | null = null;
  /**
   * The exact version this copy follows, the version of the computer it
   * controls (`follow`): while set, the channel's feed is not read, so the
   * offer stays that version, and Update and restart installs it.
   */
  let following: string | undefined;
  /** The followed version downloaded and checked, ready to install with no download. */
  let downloaded: string | undefined;

  const locked = () => lockedChannel(options.policy?.current() ?? null);
  /** The channel read: the policy's when it locks one, else the saved choice. */
  const reads = (): UpdateChannel => locked()?.channel ?? channel;

  function status(): UpdateStatus {
    const available = offer !== null && isNewerVersion(offer.version, options.currentVersion);
    const lock = locked();
    const channel = reads();
    const work = saving.status();
    const found = {
      currentVersion: options.currentVersion,
      channel,
      latestVersion: offer?.version ?? null,
    };
    return {
      ...found,
      updateAvailable: available,
      releaseUrl: offer?.releaseUrl ?? options.releasesUrl,
      upgradeCommand: "",
      channelChoice: true,
      phase,
      ...(available && !blocked ? { install: { asksPassword: false, restarts: true } } : {}),
      ...(percent === undefined ? {} : { percent }),
      ...(blocked || problem ? { problem: blocked ?? problem } : {}),
      ...(checkedAt === undefined ? {} : { checkedAt }),
      ...(phase === "idle" && !available ? { notice: nothingNewerNotice(found) } : {}),
      ...(work ? { work } : {}),
      ...(lock ? { channelLock: lock.lock } : {}),
    };
  }

  /**
   * The saved choice is read from disk: the window opened beside a first mate
   * a command started changes it from its own process, and an offer found on
   * the channel before is not one on the channel followed now.
   */
  function known(): KnownUpdate {
    const followed = locked()?.channel ?? readUpdateChannelMarker(options.dataRoot) ?? channel;
    const version = followed === reads() ? offer?.version : undefined;
    const newer = version && isNewerVersion(version, options.currentVersion);
    return { channel: followed, offered: newer ? version : null };
  }

  function persist(): void {
    if (saved) return;
    const marker = readUpdateMarker(options.dataRoot);
    if (!marker || marker.version || marker.cameThroughOldCask)
      saveMacUpdateChannel(options.dataRoot, channel);
    saved = true;
  }

  /**
   * Reads the feed once the saved answer is four hours old, or now when
   * `force` says so; a read already running is joined, and a consented
   * update is left alone. A failed read keeps what the last one found
   * (docs/alpha.md "Update channels"): a pressed check says it failed beside
   * it, and the quiet read says nothing.
   */
  function read(force: boolean, pressed: boolean): Promise<UpdateStatus> {
    if (phase === "downloading" || phase === "installing" || phase === "ready")
      return Promise.resolve(status());
    // A followed version is the offer: the channel's newest never replaces it.
    if (following) return Promise.resolve(status());
    if (checking) {
      loud ||= pressed;
      return checking;
    }
    if (!force && checkedAt !== undefined && now() - checkedAt < 4 * 60 * 60 * 1000)
      return Promise.resolve(status());
    const reading = generation;
    loud = pressed;
    checking = Promise.resolve().then(async () => {
      phase = "checking";
      try {
        await options.policy?.ready;
        const wanted = reads();
        persist();
        const mark = options.activeMarks?.next() ?? undefined;
        const next = await options.driver.check(wanted, mark);
        if (reading !== generation) return status();
        if (
          next &&
          !isStableVersion(next.version) &&
          !(wanted === "alpha" && isAlphaVersion(next.version))
        ) {
          throw new Error("The release does not belong to this channel.");
        }
        offer = next;
        problem = undefined;
        phase = "idle";
        checkedAt = now();
      } catch {
        if (reading === generation) {
          // Nothing read yet has nothing to keep quiet about: the copy is not up to date.
          if (loud || checkedAt === undefined) {
            phase = "error";
            problem = UPDATE_PROBLEMS.checkFailed;
          } else phase = problem ? "error" : "idle";
        }
      } finally {
        if (reading === generation) checking = undefined;
      }
      return status();
    });
    return checking;
  }

  const getStatus = (): Promise<UpdateStatus> => read(false, false);

  // A pressed check reads the feed now, past the saved answer.
  const checkNow = (): Promise<UpdateStatus> => read(true, true);

  async function setChannel(next: UpdateChannel): Promise<UpdateStatus> {
    if (phase === "installing" || phase === "ready")
      throw new Error(m.updateChannelWhileInstalling());
    await options.policy?.ready;
    if (locked()) throw new PolicyLocked("updateChannel");
    // Save first: a failed write leaves the old subscription and download untouched.
    saveMacUpdateChannel(options.dataRoot, next);
    saved = true;
    channel = next;
    forget();
    return getStatus();
  }

  /**
   * The channel read changed: every check, offer and download of the one
   * before is let go, so nothing it found is offered or installed.
   */
  function forget(): void {
    generation++;
    download?.abort();
    download = undefined;
    checking = undefined;
    checkedAt = undefined;
    offer = null;
    following = undefined;
    downloaded = undefined;
    percent = undefined;
    problem = undefined;
    phase = "idle";
  }

  // A policy that locks another channel, or no longer locks one, is a
  // channel change the person did not make: what the last channel found
  // goes, as when they change it, unless an update is already staged.
  let readBefore: UpdateChannel | null = null;
  options.policy?.subscribe(() => {
    const reading = reads();
    if (
      readBefore !== null &&
      reading !== readBefore &&
      phase !== "installing" &&
      phase !== "ready"
    )
      forget();
    readBefore = reading;
  });
  void options.policy?.ready.then(() => {
    readBefore = reads();
  });

  function isInstalling(): boolean {
    return download !== undefined || phase === "installing";
  }

  /**
   * A try that failed for a reason the host did not write: its own error
   * goes to the local record, since the words name only what its typed
   * facts say (docs/mac-installation.md, "When an update does not go
   * through"), and the words are answered.
   */
  function failedWith(
    error: unknown,
    at: Pick<UpdateFailureLine, "version" | "update" | "step">,
    otherwise: string,
  ): string {
    const failure = macUpdateFailure(error, at.step === "download" && (percent ?? 0) > 0);
    void failures.append({
      at: new Date(now()).toISOString(),
      from: options.currentVersion,
      ...at,
      ...failure,
      error: cleanUpdateError(error instanceof Error ? error.message : String(error)),
    });
    return macUpdateFailureWords(failure, otherwise);
  }

  /** The install under way, which Update later waits on to answer where it rests. */
  let inFlight: Promise<FollowedInstallResult> | undefined;

  function install(stillWanted?: () => boolean): Promise<FollowedInstallResult> {
    if (inFlight) return installOnce(stillWanted);
    const run = installOnce(stillWanted);
    inFlight = run;
    void run.finally(() => {
      if (inFlight === run) inFlight = undefined;
    });
    return run;
  }

  async function installOnce(stillWanted?: () => boolean): Promise<FollowedInstallResult> {
    if (blocked) return { ok: false, problem: blocked };
    if (isInstalling()) return { ok: false, problem: m.updateAlreadyInstalling() };
    const consent = generation;
    // Update and restart installs the newest version: it reads the feed first, and a
    // failed read installs the version already offered. A staged update reads nothing,
    // and neither does a followed version, which is the offer (`follow`).
    const current = following ? status() : await read(true, false);
    if (consent !== generation) return { ok: false, problem: m.updateChannelLetGo() };
    if (isInstalling()) return { ok: false, problem: m.updateAlreadyInstalling() };
    if (!current.updateAvailable || !offer) return { ok: false, problem: m.updateNothingNewer() };
    const wanted = offer;
    const update = following ? "followed" : "own";
    let step: "download" | "install" = "download";
    const controller = new AbortController();
    download = controller;
    phase = "downloading";
    percent = 0;
    problem = undefined;
    try {
      const alreadyStaged = current.phase === "ready";
      if (!alreadyStaged && !(following && downloaded === wanted.version))
        await options.driver.download(
          wanted,
          (value) => {
            if (consent === generation && Number.isFinite(value))
              percent = Math.max(0, Math.min(100, value));
          },
          controller.signal,
        );
      if (consent !== generation || controller.signal.aborted)
        return { ok: false, problem: m.updateChannelLetGo() };
      phase = "installing";
      // The crew's work stops where nothing is lost before the copy is
      // replaced; Update later lets the update go first.
      if (!(await saving.save())) {
        if (consent === generation) phase = alreadyStaged ? "ready" : "idle";
        return { ok: false, later: true, problem: UPDATE_LATER };
      }
      // Someone started using the app while the work was saved: it stays as it was.
      if (stillWanted && !stillWanted()) {
        saving.release();
        if (consent === generation) phase = alreadyStaged ? "ready" : "idle";
        return { ok: false, later: true, problem: UPDATE_LATER };
      }
      let kept: void | MacInstallKept;
      step = "install";
      try {
        kept = await options.driver.install(wanted.version, stillWanted);
      } catch (error) {
        // Nothing replaced this copy: the work it stopped carries on.
        saving.release();
        throw error;
      }
      // Someone started using the app before it quit: it keeps running, staged or as it was.
      if (kept) {
        saving.release();
        if (consent === generation) phase = alreadyStaged || kept === "staged" ? "ready" : "idle";
        return { ok: false, later: true, problem: UPDATE_LATER };
      }
      return { ok: true };
    } catch (error) {
      const message = controller.signal.aborted
        ? m.updateChannelLetGo()
        : error instanceof MacUpdateProblem
          ? error.message
          : failedWith(error, { version: wanted.version, update, step }, m.updateMacNotInstalled());
      if (consent === generation) {
        phase = error instanceof MacUpdateReadyProblem ? "ready" : "error";
        problem = message;
        // Nothing staged, and the archive may be what failed: the next follow
        // downloads and checks it again rather than install it as it is.
        if (!(error instanceof MacUpdateReadyProblem)) downloaded = undefined;
      }
      if (error instanceof MacUpdateProblem && !(error instanceof MacUpdateReadyProblem))
        blocked = message;
      if (error instanceof MacUpdateNoAnswer) return { ok: false, problem: message, reopen: true };
      return { ok: false, problem: message };
    } finally {
      if (download === controller) download = undefined;
    }
  }

  /**
   * Gets one exact version ready, the version of the computer this copy
   * controls (docs/view.md, "Following the home's version"): reads that
   * version's own manifest, downloads and checks it, and answers once it
   * is ready to install. From then on the offer is that version, so Update
   * and restart, here or asked from afar, installs it with no download.
   */
  async function follow(version: string): Promise<AppFollowResult> {
    if (blocked) return { ok: false, reason: "installation", problem: blocked };
    if (!options.driver.checkVersion) return { ok: false, reason: "installation" };
    // A version already followed is ready again, staged too: installing it again downloads nothing.
    if (following === version && (downloaded === version || phase === "ready")) return { ok: true };
    if (isInstalling()) return { ok: false, failed: m.updateAlreadyInstalling() };
    // Another version staged and kept running is no longer the target: the driver stages this
    // one in its place before it quits, and until then the staged one applies at the next start.
    // A channel read or download under way is let go: the followed version is the offer.
    const consent = ++generation;
    checking = undefined;
    following = version;
    downloaded = undefined;
    let next: MacUpdateOffer | null;
    try {
      next = await options.driver.checkVersion(version);
    } catch (error) {
      if (consent === generation) following = undefined;
      // A manifest read says only that it failed; the record keeps why.
      failedWith(error, { version, update: "followed", step: "read" }, UPDATE_PROBLEMS.checkFailed);
      return { ok: false, failed: UPDATE_PROBLEMS.checkFailed };
    }
    if (consent !== generation) return { ok: false, failed: m.updateChannelLetGo() };
    if (!next || next.version !== version) {
      following = undefined;
      return { ok: false, reason: "unpublished" };
    }
    offer = next;
    checkedAt = now();
    problem = undefined;
    const controller = new AbortController();
    download = controller;
    phase = "downloading";
    percent = 0;
    try {
      await options.driver.download(
        next,
        (value) => {
          if (consent === generation && Number.isFinite(value))
            percent = Math.max(0, Math.min(100, value));
        },
        controller.signal,
      );
    } catch (error) {
      const message = controller.signal.aborted
        ? m.updateChannelLetGo()
        : error instanceof MacUpdateProblem
          ? error.message
          : failedWith(
              error,
              { version, update: "followed", step: "download" },
              m.updateMacNotInstalled(),
            );
      if (consent === generation) {
        phase = "error";
        problem = message;
      }
      if (error instanceof MacUpdateProblem) {
        blocked = message;
        return { ok: false, reason: "installation", problem: message };
      }
      return { ok: false, failed: message };
    } finally {
      if (download === controller) download = undefined;
    }
    if (consent !== generation || controller.signal.aborted)
      return { ok: false, failed: m.updateChannelLetGo() };
    downloaded = version;
    phase = "idle";
    percent = undefined;
    return { ok: true };
  }

  /**
   * Installs the followed version, and only it: a channel change or another
   * followed version since it got ready refuses, so the app never starts
   * again on a version nobody asked it to follow.
   */
  function installFollowed(
    version: string,
    stillWanted: () => boolean,
  ): Promise<FollowedInstallResult> {
    if (following !== version || offer?.version !== version)
      return Promise.resolve({ ok: false, problem: m.updateMacNotInstalled() });
    return install(stillWanted);
  }

  /**
   * Stops following a version: the next read is the channel's own again. A
   * version staged and kept running is no longer offered; until another is
   * staged in its place it applies at the next start, as the driver says.
   */
  function unfollow(): void {
    // A version being replaced stays; its download in the background goes.
    if (!following || phase === "installing") return;
    generation++;
    download?.abort();
    download = undefined;
    following = undefined;
    downloaded = undefined;
    offer = null;
    checkedAt = undefined;
    percent = undefined;
    phase = "idle";
  }

  return {
    known,
    getStatus,
    checkNow,
    setChannel,
    install: () => install(),
    follow,
    installFollowed,
    unfollow,
    later: async () => {
      // A save let go ends its install, which sets the phase it rests in: answer from there.
      if (saving.later()) await inFlight;
      return status();
    },
    openReleasePage: async () => {
      await options.openExternal(offer?.releaseUrl ?? options.releasesUrl);
    },
  };
}
