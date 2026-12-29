import { constants } from "node:fs";
import { access, rm } from "node:fs/promises";
import { release } from "node:os";
import { dirname, join } from "node:path";
import { ACTIVE_MARK_HEADER } from "@core/update/activeMark";
import { MacUpdateNotStaged, macUpdateFailure } from "@core/update/macUpdateFailures";
import {
  type MacUpdateDriver,
  type MacUpdateOffer,
  MacUpdateProblem,
  MacUpdateReadyProblem,
} from "@core/update/macUpdates";
import { versionFeed, versionManifestUrl } from "@core/update/releaseFeeds";
import { releaseSource } from "@core/update/releaseSource";
import { type DownloadFailure, downloadFromSources } from "@core/update/updateSource";
import { UPDATE_PROBLEMS } from "@shared/updateWords";
import { app, autoUpdater, type ClientRequest, session } from "electron";
import type {
  MacUpdater,
  ProgressInfo,
  Provider,
  ResolvedUpdateFileInfo,
  UpdateCheckResult,
  UpdateInfo,
} from "electron-updater";
import type { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor";
import type { ProviderRuntimeOptions } from "electron-updater/out/providers/Provider";
import { runsReplacedCopy, startInstalledCopy } from "../installedCopy";
import { readMacInstallation } from "./macInstallation";
import { StagingLimit } from "./macStagingLimit";

/**
 * Where electron-updater keeps a random per-install ID, in the data folder, to place a copy in a
 * staged rollout. Unpatched, it also sends that ID with every feed read. The one identifier that
 * leaves for us is Diagnostics' install ID (docs/sharing.md), so our patch of the library
 * (patches/electron-updater@6.8.9.patch) sends none, every copy takes every release, and an
 * earlier version's file is removed (docs/alpha.md, "Update channels").
 */
export const UPDATER_ID_FILE = ".updaterId";

/** The release feed the library reads a channel from. */
const CHANNEL_FEED = {
  provider: "generic",
  url: releaseSource.feedUrl,
  useMultipleRangeRequest: false,
} as const;

/**
 * A provider the library reads one exact version from, its own published
 * manifest beside the channel feeds (docs/view.md, "Following the home's
 * version"), with the same metadata and checks a channel's feed gets.
 */
function versionProvider(base: typeof Provider) {
  return class VersionFeed extends base<UpdateInfo> {
    constructor(
      private readonly feed: { version: string },
      _updater: unknown,
      runtimeOptions: ProviderRuntimeOptions,
    ) {
      super(runtimeOptions);
    }
    async getLatestVersion(): Promise<UpdateInfo> {
      const url = versionManifestUrl(releaseSource.feedUrl, this.feed.version);
      const text = await this.httpRequest(url);
      if (text === null) throw new Error("The published manifest was empty.");
      return versionFeed(text, this.feed.version) as UpdateInfo;
    }
    resolveFiles(info: UpdateInfo): ResolvedUpdateFileInfo[] {
      return info.files.map((file) => ({ url: new URL(file.url), info: file }));
    }
  };
}

/** Whose failure one download's error is, by its typed facts. */
function downloadFailure(error: unknown): DownloadFailure {
  if (macUpdateFailure(error, false).kind === "checksum") return "mismatch";
  // The network is Chromium's here, so only this computer's files fail with a system call.
  return (error as NodeJS.ErrnoException).syscall ? "computer" : "source";
}

/** How the app ends before Squirrel replaces it, and what it does when that does not go ahead. */
export type UpdateRestart = {
  /**
   * Ends what runs from this copy, then the app's own work; false keeps the
   * app running, when the update is no longer wanted once that ended.
   */
  prepare: (stillWanted?: () => boolean) => Promise<boolean>;
  /** The app was not replaced after `prepare`: what it stopped starts again. */
  notReplaced: () => Promise<void>;
};

/** Electron/Squirrel owns signed app replacement; core owns subscription and consent (INF-640). */
export function createMacUpdateDriver(restart: UpdateRestart): MacUpdateDriver {
  // The library's own place for it this run; nothing reads it any more.
  void rm(join(app.getPath("userData"), UPDATER_ID_FILE), { force: true }).catch(() => {});
  let updater: MacUpdater | undefined;
  let exact: ReturnType<typeof versionProvider> | undefined;
  let checked: UpdateCheckResult | null = null;
  /** The version Squirrel staged; it applies at the next start until another is staged in its place. */
  let nativeReady: string | undefined;
  /** The version whose archive the last download finished and checked, the only one Squirrel can stage. */
  let archive: string | undefined;
  const stagingLimit = new StagingLimit();
  let queue: Promise<unknown> = Promise.resolve();
  // The library shares the checked offer with downloadUpdate. Serialize checks so an older
  // channel request can never replace a newer request's provider or download target.
  function serial<T>(run: () => Promise<T>): Promise<T> {
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  }
  function requireDirectCopy(): void {
    if (readMacInstallation().kind !== "direct")
      throw new MacUpdateProblem(UPDATE_PROBLEMS.installation);
  }
  async function engine(): Promise<MacUpdater> {
    requireDirectCopy();
    if (!updater) {
      const { MacUpdater, Provider } = await import("electron-updater");
      exact = versionProvider(Provider);
      updater = new MacUpdater(CHANNEL_FEED);
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      updater.disableDifferentialDownload = true;
      // Every copy takes every release, so a feed naming a staged rollout never makes the
      // library mint its per-install ID (UPDATER_ID_FILE).
      updater.isUserWithinRollout = () => true;
      // The UI reports bounded, readable errors, not URLs, headers or the loopback proxy's secret;
      // the core keeps each failure's own error, cleaned of those, in its local record.
      updater.logger = null;
      // The library forwards native errors through its own EventEmitter. An unhandled
      // error event would crash the app before our awaited operation can report it.
      updater.on("error", () => {});
    }
    return updater;
  }
  return {
    installation: readMacInstallation(),
    check: (channel, mark) =>
      serial(async () => {
        const current = await engine();
        current.channel = channel === "stable" ? "latest" : "alpha";
        current.allowPrerelease = channel === "alpha";
        // The library's channel setter enables downgrades. Always turn them off afterward.
        current.allowDowngrade = false;
        // The active mark rides this feed read alone: the library hands its request headers to
        // every request, and a download must never carry it (src/core/update/activeMark.ts).
        current.requestHeaders = mark ? { [ACTIVE_MARK_HEADER]: mark.value } : null;
        try {
          checked = await current.checkForUpdates();
        } catch (error) {
          if ((error as { code?: string }).code === "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND") {
            checked = null;
            return null;
          }
          // A failed read keeps the offer it last found, which the library keeps too, so
          // Update and restart can still download that version (docs/alpha.md "Update channels").
          throw error;
        } finally {
          current.requestHeaders = null;
        }
        // A result means the library read the feed; an inactive library answers null and reads nothing.
        if (checked) mark?.answered();
        return checked
          ? {
              version: checked.updateInfo.version,
              releaseUrl: releaseSource.releaseUrl(checked.updateInfo.version),
            }
          : null;
      }),
    checkVersion: (version) =>
      serial(async () => {
        const current = await engine();
        if (!exact) throw new Error("The update library did not load.");
        // This read alone goes to the version's manifest; the download keeps the provider it found.
        current.setFeedURL({ provider: "custom", updateProvider: exact, version } as never);
        current.allowDowngrade = false;
        current.requestHeaders = null;
        try {
          checked = await current.checkForUpdates();
        } catch (error) {
          checked = null;
          // A version with no manifest is not published: nothing to offer.
          if ((error as { statusCode?: number }).statusCode === 404) return null;
          throw error;
        } finally {
          current.setFeedURL(CHANNEL_FEED);
        }
        // As a channel's read, the offer is the version read; the core decides it is newer.
        return checked
          ? {
              version: checked.updateInfo.version,
              releaseUrl: releaseSource.releaseUrl(checked.updateInfo.version),
            }
          : null;
      }),
    download: (offer: MacUpdateOffer, progress, signal) =>
      serial(async () => {
        if (!app.isPackaged || Number(release().split(".")[0]) < 21)
          throw new MacUpdateProblem(UPDATE_PROBLEMS.macTooOld);
        const bundle = dirname(dirname(dirname(process.execPath)));
        // A translocated or mounted app is not a writable installation. Do not ask Squirrel to
        // move it, or quietly choose another copy; the person installs from the disk image first.
        if (!app.isInApplicationsFolder())
          throw new MacUpdateProblem(UPDATE_PROBLEMS.notInApplications);
        try {
          await access(bundle, constants.W_OK);
          await access(dirname(bundle), constants.W_OK);
        } catch {
          throw new MacUpdateProblem(UPDATE_PROBLEMS.unwritable);
        }
        const current = await engine();
        if (
          !checked?.isUpdateAvailable ||
          checked.updateInfo.version !== offer.version ||
          signal.aborted
        )
          throw new Error("The update offer changed.");
        const file = checked.updateInfo.files[0];
        if (!file) throw new Error("The update names no file.");
        const { CancellationToken } = await import("electron-updater");
        const published = file.url;
        archive = undefined;
        try {
          await downloadFromSources({
            url: published,
            signal,
            // The library's own session, so a speed test takes its download's way out, proxy included.
            fetchImpl: (input, init) =>
              session
                .fromPartition("electron-updater", { cache: false })
                .fetch(input as string, init),
            failure: downloadFailure,
            download: async (url, stop, onReceived) => {
              // The library reads the offer's address as each download starts, and keeps the
              // offer's published checksum.
              file.url = url;
              // A cancelled token stays cancelled, so each place's download takes a new one.
              const cancellation = new CancellationToken();
              // The library's cancel leaves its request open, and an answer empties the temporary
              // file by name, which by then is the next download's. Its checksum reads the bytes
              // as they arrive, so it would pass the broken file. Closing the session's
              // connections misses HTTP/1.1, so each request is stopped itself. One that
              // answered is left: the library closes its file at the next bytes, which a
              // stopped request never gets.
              const unanswered = new Set<ClientRequest>();
              // The library's types leave this field out.
              const { httpExecutor } = current as unknown as { httpExecutor: ElectronHttpExecutor };
              const createRequest = httpExecutor.createRequest;
              httpExecutor.createRequest = (options, answer) => {
                const request: ClientRequest = createRequest.call(
                  httpExecutor,
                  options,
                  (response) => {
                    unanswered.delete(request);
                    answer(response);
                  },
                );
                unanswered.add(request);
                return request;
              };
              const cancel = () => {
                cancellation.cancel();
                for (const request of unanswered) request.abort();
              };
              const onProgress = (info: ProgressInfo) => {
                onReceived({ bytes: info.transferred, total: info.total });
                progress(info.percent);
              };
              stop.addEventListener("abort", cancel, { once: true });
              if (stop.aborted) cancel();
              current.on("download-progress", onProgress);
              try {
                await current.downloadUpdate(cancellation);
              } finally {
                httpExecutor.createRequest = createRequest;
                stop.removeEventListener("abort", cancel);
                current.removeListener("download-progress", onProgress);
              }
            },
          });
          archive = offer.version;
        } finally {
          file.url = published;
        }
      }),
    install: async (version, stillWanted) => {
      // Asked before native staging, which Squirrel applies at the next start whatever
      // follows: someone using the app by then keeps it running, with nothing staged.
      if (stillWanted && !stillWanted()) return "unstaged";
      const current = await engine();
      // With autoInstallOnAppQuit=false, the library has only downloaded and checksummed the
      // ZIP. Native staging (including signature verification) starts only after consent.
      // Squirrel's completion names no version, so only the archive downloaded last is staged,
      // and only when it is the version asked for; a version staged already quits as it is.
      if (nativeReady !== version && archive !== version)
        throw new Error("The update offer changed.");
      // Squirrel took no feed at the download when this program's file is deleted ("Could not get
      // code signature for running application"), and then answers no check at all. So a copy
      // replaced under this process starts the installed one, which updates.
      const replaced = runsReplacedCopy();
      const stages = !replaced && nativeReady !== version;
      if (stages) stagingLimit.refuseAnother(version);
      if (stages)
        await new Promise<void>((resolve, reject) => {
          const cleanup = () => {
            stopLimit();
            autoUpdater.removeListener("error", failed);
            autoUpdater.removeListener("update-downloaded", ready);
          };
          // Squirrel's errors carry no code; their words go on, typed as a staging failure.
          const failed = (error: Error) => {
            cleanup();
            reject(new MacUpdateNotStaged(error.message, { cause: error }));
          };
          const ready = () => {
            nativeReady = version;
            stagingLimit.answered();
            cleanup();
            resolve();
          };
          const stopLimit = stagingLimit.start(version, (error) => {
            cleanup();
            reject(error);
          });
          autoUpdater.once("error", failed);
          autoUpdater.once("update-downloaded", ready);
          try {
            autoUpdater.checkForUpdates();
          } catch (error) {
            failed(error instanceof Error ? error : new Error(String(error)));
          }
        });
      // Asked again once staged, before shutdown: someone who came back while Squirrel staged
      // keeps the app running. The staged version stays, so a later install of it quits with
      // no staging, and one of another version stages that one in its place.
      if (stillWanted && !stillWanted()) return replaced ? "unstaged" : "staged";
      // Squirrel's quitAndInstall must not outrun the app's asynchronous task/session shutdown.
      const notReplaced = () => void restart.notReplaced();
      try {
        if (!(await restart.prepare(stillWanted))) return replaced ? "unstaged" : "staged";
        if (replaced) {
          startInstalledCopy([]);
          app.quit();
          return;
        }
        // Squirrel says a relaunch it could not make as an error event, after the call returned.
        autoUpdater.once("error", notReplaced);
        current.quitAndInstall();
      } catch {
        autoUpdater.removeListener("error", notReplaced);
        await restart.notReplaced();
        throw new MacUpdateReadyProblem(UPDATE_PROBLEMS.staged);
      }
    },
  };
}
