import type { EventEmitter } from "node:events";
import { access } from "node:fs/promises";
import { app, autoUpdater } from "electron";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { releaseSource } from "../../core/update/releaseSource";
import { INFINITARY_TAP } from "../../core/update/updateChannels";
import { runsReplacedCopy, startInstalledCopy } from "../installedCopy";
import { readMacInstallation } from "./macInstallation";
import { createMacUpdateDriver, type UpdateRestart } from "./macUpdates";

const state = vi.hoisted(() => ({
  engine: null as unknown as EventEmitter & {
    autoDownload: boolean;
    autoInstallOnAppQuit: boolean;
    allowDowngrade: boolean;
    allowPrerelease: boolean;
    channel: string;
    disableDifferentialDownload: boolean;
    httpExecutor: {
      createRequest: (options: object, answer: (response: object) => void) => unknown;
    };
  },
  checked: vi.fn(),
  downloaded: vi.fn(),
  quit: vi.fn(),
  cancel: vi.fn(),
  fetched: vi.fn(),
  requested: vi.fn(),
}));
vi.mock("../installedCopy", () => ({
  runsReplacedCopy: vi.fn(() => false),
  startInstalledCopy: vi.fn(),
}));
vi.mock("./macInstallation", () => ({ readMacInstallation: vi.fn(() => ({ kind: "direct" })) }));
vi.mock("node:fs/promises", () => ({ access: vi.fn(async () => {}), rm: vi.fn(async () => {}) }));
vi.mock("node:os", () => ({ release: () => "24.6.0" }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  const native = Object.assign(new EventEmitter(), { checkForUpdates: vi.fn() });
  return {
    app: {
      isPackaged: true,
      quit: vi.fn(),
      isInApplicationsFolder: vi.fn(() => true),
      getPath: () => "/Users/someone/Library/Application Support/infinitary",
    },
    autoUpdater: native,
    session: { fromPartition: () => ({ fetch: state.fetched }) },
  };
});
vi.mock("electron-updater", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    // The base of the exact-version feed; macUpdateFeed.test.ts reads that feed through the real one.
    Provider: class {},
    CancellationToken: class {
      cancel = state.cancel;
    },
    MacUpdater: class extends EventEmitter {
      autoDownload = true;
      autoInstallOnAppQuit = true;
      allowDowngrade = false;
      allowPrerelease = false;
      disableDifferentialDownload = false;
      httpExecutor = { createRequest: state.requested };
      private chosen = "";
      set channel(value: string) {
        this.chosen = value;
        this.allowDowngrade = true;
      }
      get channel() {
        return this.chosen;
      }
      constructor() {
        super();
        state.engine = this;
      }
      checkForUpdates = state.checked;
      downloadUpdate = state.downloaded;
      quitAndInstall = state.quit;
    },
  };
});

/** What the library answers for a published version, its one file at the feed's address. */
function published(version: string) {
  const url = `https://downloads.getinfinitary.com/releases/v${version}/Infinitary-${version}-universal.zip`;
  return {
    isUpdateAvailable: true,
    updateInfo: { version, files: [{ url, sha512: "published" }] },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(readMacInstallation).mockReturnValue({ kind: "direct" });
  vi.mocked(runsReplacedCopy).mockReturnValue(false);
  autoUpdater.removeAllListeners();
  vi.mocked(app.isInApplicationsFolder).mockReturnValue(true);
  vi.mocked(access).mockResolvedValue();
  state.checked.mockResolvedValue(published("0.5.0-alpha.10"));
  state.downloaded.mockResolvedValue([]);
});

/** The app's side of a restart, whose shutdown goes ahead unless the test says otherwise. */
function restart(prepare: UpdateRestart["prepare"] = async () => true) {
  return { prepare, notReplaced: vi.fn(async () => {}) };
}

/** Checks the channel and downloads the version it offers, as the core does before an install. */
async function downloadedOffer(driver: ReturnType<typeof createMacUpdateDriver>): Promise<string> {
  const offer = await driver.check("alpha");
  if (!offer) throw new Error("fixture must offer the next alpha");
  await driver.download(offer, vi.fn(), new AbortController().signal);
  return offer.version;
}

// INF-640: the Electron adapter never silently downloads, downgrades, installs on quit or bypasses shutdown.
describe("Mac updater native effects", () => {
  // Captain's revised INF-643: a Homebrew-owned copy never reaches the native updater.
  it("refuses Homebrew ownership even if it changes after the offer was checked", async () => {
    const shutdown = vi.fn(async () => true);
    const driver = createMacUpdateDriver(restart(shutdown));
    const offer = await driver.check("alpha");
    if (!offer) throw new Error("fixture must offer an update");
    vi.mocked(readMacInstallation).mockReturnValue({
      kind: "homebrew",
      channel: "alpha",
      tap: INFINITARY_TAP,
    });
    await expect(driver.download(offer, vi.fn(), new AbortController().signal)).rejects.toThrow(
      "Homebrew",
    );
    await expect(driver.install(offer.version)).rejects.toThrow("Homebrew");
    await expect(driver.check("stable")).rejects.toThrow("Homebrew");
    expect(state.downloaded).not.toHaveBeenCalled();
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(shutdown).not.toHaveBeenCalled();
    expect(state.quit).not.toHaveBeenCalled();
  });

  it("sets the requested feed channel, then disables downgrades and automatic effects", async () => {
    const driver = createMacUpdateDriver(restart());
    expect(await driver.check("alpha")).toEqual({
      version: "0.5.0-alpha.10",
      releaseUrl: releaseSource.releaseUrl("0.5.0-alpha.10"),
    });
    expect(state.engine).toMatchObject({
      channel: "alpha",
      allowPrerelease: true,
      allowDowngrade: false,
      autoDownload: false,
      autoInstallOnAppQuit: false,
      disableDifferentialDownload: true,
    });
    await driver.check("stable");
    expect(state.engine).toMatchObject({
      channel: "latest",
      allowPrerelease: false,
      allowDowngrade: false,
    });
    expect(state.downloaded).not.toHaveBeenCalled();
    expect(state.quit).not.toHaveBeenCalled();
  });

  it("refuses a mounted or unwritable app before downloading", async () => {
    const driver = createMacUpdateDriver(restart());
    const offer = await driver.check("alpha");
    if (!offer) throw new Error("fixture must offer the next alpha");
    vi.mocked(app.isInApplicationsFolder).mockReturnValue(false);
    await expect(driver.download(offer, vi.fn(), new AbortController().signal)).rejects.toThrow(
      "Copy Infinitary into Applications",
    );
    vi.mocked(app.isInApplicationsFolder).mockReturnValue(true);
    vi.mocked(access).mockRejectedValue(new Error("EACCES"));
    await expect(driver.download(offer, vi.fn(), new AbortController().signal)).rejects.toThrow(
      "cannot replace this copy",
    );
    expect(state.downloaded).not.toHaveBeenCalled();
  });

  it("passes progress and cancellation to the pinned download without staging it", async () => {
    const driver = createMacUpdateDriver(restart());
    const offer = await driver.check("alpha");
    if (!offer) throw new Error("fixture must offer the next alpha");
    const controller = new AbortController();
    const progress = vi.fn();
    state.downloaded.mockImplementation(async () => {
      state.engine.emit("download-progress", { percent: 42 });
      controller.abort();
    });
    await driver.download(offer, progress, controller.signal);
    expect(progress).toHaveBeenCalledWith(42);
    expect(state.cancel).toHaveBeenCalledTimes(1);
    expect(state.engine.listenerCount("download-progress")).toBe(0);
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(state.quit).not.toHaveBeenCalled();
  });

  it("refuses an offer that a later check replaced", async () => {
    const driver = createMacUpdateDriver(restart());
    const old = await driver.check("alpha");
    if (!old) throw new Error("fixture must offer the next alpha");
    state.checked.mockResolvedValue({ isUpdateAvailable: true, updateInfo: { version: "0.5.0" } });
    await driver.check("stable");
    await expect(driver.download(old, vi.fn(), new AbortController().signal)).rejects.toThrow(
      "offer changed",
    );
    expect(state.downloaded).not.toHaveBeenCalled();
  });

  it("waits for native signature/staging success and finished shutdown before replacement", async () => {
    const order: string[] = [];
    let finishShutdown!: () => void;
    const disposed = new Promise<void>((resolve) => {
      finishShutdown = resolve;
    });
    let shutdownStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      shutdownStarted = resolve;
    });
    const driver = createMacUpdateDriver(
      restart(async () => {
        order.push("shutdown");
        shutdownStarted();
        await disposed;
        order.push("settled");
        return true;
      }),
    );
    const version = await downloadedOffer(driver);
    vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
      order.push("native check");
      autoUpdater.emit("update-downloaded");
    });
    state.quit.mockImplementation(() => {
      order.push("replace");
    });
    const installing = driver.install(version);
    await started;
    expect(order).toEqual(["native check", "shutdown"]);
    expect(state.quit).not.toHaveBeenCalled();
    finishShutdown();
    await installing;
    expect(order).toEqual(["native check", "shutdown", "settled", "replace"]);
  });

  it("does not shut down or replace after native signature verification fails", async () => {
    const shutdown = vi.fn(async () => true);
    const driver = createMacUpdateDriver(restart(shutdown));
    const version = await downloadedOffer(driver);
    let checked!: () => void;
    const nativeCheck = new Promise<void>((resolve) => {
      checked = resolve;
    });
    vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
      checked();
    });
    const installing = driver.install(version);
    const failed = expect(installing).rejects.toThrow("Signature refused");
    await nativeCheck;
    expect(() => {
      const error = new Error("Signature refused");
      state.engine.emit("error", error);
      autoUpdater.emit("error", error);
    }).not.toThrow();
    await failed;
    expect(shutdown).not.toHaveBeenCalled();
    expect(state.quit).not.toHaveBeenCalled();
    expect(autoUpdater.listenerCount("update-downloaded")).toBe(0);
  });
  it("keeps running, staged, when someone came back while native staging was pending, and later quits with no staging", async () => {
    const shutdown = vi.fn(async () => true);
    const driver = createMacUpdateDriver(restart(shutdown));
    const version = await downloadedOffer(driver);
    let checked!: () => void;
    const nativeCheck = new Promise<void>((resolve) => {
      checked = resolve;
    });
    vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
      checked();
    });
    let nobodyHere = true;
    const installing = driver.install(version, () => nobodyHere);
    await nativeCheck;
    // A window came to the front while Squirrel staged.
    nobodyHere = false;
    autoUpdater.emit("update-downloaded");
    expect(await installing).toBe("staged");
    expect(shutdown).not.toHaveBeenCalled();
    expect(state.quit).not.toHaveBeenCalled();
    nobodyHere = true;
    await driver.install(version, () => nobodyHere);
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(shutdown).toHaveBeenCalledOnce();
    expect(state.quit).toHaveBeenCalledOnce();
  });
  it("stages a newer version in place of one staged and kept running, then quits on it", async () => {
    const shutdown = vi.fn(async () => true);
    const driver = createMacUpdateDriver(restart(shutdown));
    const version = await downloadedOffer(driver);
    vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
      autoUpdater.emit("update-downloaded");
    });
    let nobodyHere = true;
    const kept = driver.install(version, () => {
      const answer = nobodyHere;
      nobodyHere = false;
      return answer;
    });
    expect(await kept).toBe("staged");
    // A newer version is read but not downloaded: nothing stages it under the older one's name.
    const newer = "0.5.0-alpha.11";
    state.checked.mockResolvedValue(published(newer));
    await driver.check("alpha");
    await expect(driver.install(newer, () => true)).rejects.toThrow("offer changed");
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
    // Once its archive is downloaded, it is staged in place of the older one and quits on it.
    expect(await downloadedOffer(driver)).toBe(newer);
    await driver.install(newer, () => true);
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(2);
    expect(state.quit).toHaveBeenCalledOnce();
  });

  it("quits on the version staged already, whatever was checked since, and stages no other", async () => {
    const shutdown = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(true);
    const driver = createMacUpdateDriver(restart(shutdown));
    const version = await downloadedOffer(driver);
    vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
      autoUpdater.emit("update-downloaded");
    });
    await expect(driver.install(version)).rejects.toThrow("update is ready");
    // A read of another version since, or one that found nothing, changes nothing staged.
    state.checked.mockResolvedValue(null);
    await driver.check("alpha");
    await driver.install(version);
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(state.quit).toHaveBeenCalledOnce();
  });
  // INF-20987: Squirrel answers no check of a program whose own files an earlier install removed.
  it("starts the installed copy, once work is saved, when this one was replaced under it", async () => {
    const order: string[] = [];
    const driver = createMacUpdateDriver(
      restart(async () => {
        order.push("shutdown");
        return true;
      }),
    );
    const version = await downloadedOffer(driver);
    vi.mocked(runsReplacedCopy).mockReturnValue(true);
    vi.mocked(startInstalledCopy).mockImplementation(() => void order.push("start installed"));
    vi.mocked(app.quit).mockImplementation(() => void order.push("quit"));
    await driver.install(version);
    expect(order).toEqual(["shutdown", "start installed", "quit"]);
    expect(autoUpdater.checkForUpdates).not.toHaveBeenCalled();
    expect(state.quit).not.toHaveBeenCalled();
  });
  it("does not stage twice when shutdown must be tried again", async () => {
    const shutdown = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue(true);
    const driver = createMacUpdateDriver(restart(shutdown));
    const version = await downloadedOffer(driver);
    vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
      autoUpdater.emit("update-downloaded");
    });
    await expect(driver.install(version)).rejects.toThrow("update is ready");
    expect(state.quit).not.toHaveBeenCalled();
    await driver.install(version);
    expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(state.quit).toHaveBeenCalledTimes(1);
  });

  // Outside request #1557: what was stopped for the replacement starts again when none comes.
  it("keeps running, staged, when shutdown finds the update no longer wanted", async () => {
    const app = restart(async (stillWanted) => stillWanted?.() !== false);
    const driver = createMacUpdateDriver(app);
    const version = await downloadedOffer(driver);
    vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
      autoUpdater.emit("update-downloaded");
    });
    const asked = [true, true, false];
    expect(await driver.install(version, () => asked.shift() ?? false)).toBe("staged");
    expect(state.quit).not.toHaveBeenCalled();
    expect(app.notReplaced).not.toHaveBeenCalled();
  });

  it("says the app was not replaced when Squirrel refuses the relaunch, at once or as an error event", async () => {
    const app = restart();
    const driver = createMacUpdateDriver(app);
    const version = await downloadedOffer(driver);
    vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
      autoUpdater.emit("update-downloaded");
    });
    state.quit.mockImplementationOnce(() => {
      throw new Error("No update is staged.");
    });
    await expect(driver.install(version)).rejects.toThrow("update is ready");
    expect(app.notReplaced).toHaveBeenCalledTimes(1);
    expect(autoUpdater.listenerCount("error")).toBe(0);

    state.quit.mockImplementationOnce(() => {});
    await driver.install(version);
    expect(app.notReplaced).toHaveBeenCalledTimes(1);
    autoUpdater.emit("error", new Error("The relaunch failed."));
    expect(app.notReplaced).toHaveBeenCalledTimes(2);
  });
});

// The approved plan "app updates on networks that reach Cloudflare badly": a Mac
// update that crawls or loses our host finishes from GitHub's copy.
describe("a Mac update's two places", () => {
  const HOST =
    "https://downloads.getinfinitary.com/releases/v0.5.0-alpha.10/Infinitary-0.5.0-alpha.10-universal.zip";
  const GITHUB =
    "https://github.com/infinitary-labs/infinitary-apps/releases/download/v0.5.0-alpha.10/Infinitary-0.5.0-alpha.10-universal.zip";

  /** Runs one download, answering the addresses the library was asked for, in order. */
  async function download(answer: (url: string) => Promise<void>, signal?: AbortSignal) {
    const offered = published("0.5.0-alpha.10");
    state.checked.mockResolvedValue(offered);
    const driver = createMacUpdateDriver(restart());
    const offer = await driver.check("alpha");
    if (!offer) throw new Error("fixture must offer the next alpha");
    const asked: string[] = [];
    state.downloaded.mockImplementation(async () => {
      const [file] = offered.updateInfo.files;
      if (!file) throw new Error("fixture must name a file");
      expect(file.sha512).toBe("published");
      asked.push(file.url);
      await answer(file.url);
    });
    const run = driver.download(offer, vi.fn(), signal ?? new AbortController().signal);
    run.catch(() => {});
    // The driver loads the library first, which a pretend clock does not wait for.
    await vi.waitUntil(() => asked.length > 0);
    return { run, asked, offered };
  }

  it("goes to GitHub at once when our host cannot be reached, and leaves the offer as published", async () => {
    const { run, asked, offered } = await download(async (url) => {
      if (url === HOST) throw new Error("net::ERR_CONNECTION_REFUSED");
    });
    await run;
    expect(asked).toEqual([HOST, GITHUB]);
    expect(offered.updateInfo.files[0]?.url).toBe(HOST);
    expect(state.fetched).not.toHaveBeenCalled();
  });

  it("keeps to our host for a wrong checksum, a full disk and an update let go", async () => {
    const checksum = Object.assign(new Error("sha512 checksum mismatch"), {
      code: "ERR_CHECKSUM_MISMATCH",
    });
    const full = Object.assign(new Error("ENOSPC: no space left on device, write"), {
      code: "ENOSPC",
      syscall: "write",
    });
    for (const error of [checksum, full]) {
      const { run, asked } = await download(async () => {
        throw error;
      });
      await expect(run).rejects.toBe(error);
      expect(asked).toEqual([HOST]);
    }
    const letGo = new AbortController();
    const { run, asked } = await download(async () => {
      letGo.abort();
      throw new Error("cancelled");
    }, letGo.signal);
    await expect(run).rejects.toThrow("cancelled");
    expect(asked).toEqual([HOST]);
  });

  it("cancels a crawl once GitHub tested faster, then downloads GitHub's copy", async () => {
    vi.useFakeTimers({
      toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance"],
    });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    state.fetched.mockImplementation(async () => new Response(new Uint8Array(2_000_000)));
    let stop: (() => void) | undefined;
    state.cancel.mockImplementation(() => stop?.());
    const { run, asked } = await download((url) =>
      url === GITHUB
        ? Promise.resolve()
        : new Promise((_, reject) => {
            stop = () => reject(new Error("cancelled"));
          }),
    );
    await vi.advanceTimersByTimeAsync(29_000);
    expect(state.fetched).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    await run;
    expect(state.fetched.mock.calls.map(([url]) => url)).toEqual([GITHUB]);
    expect(state.cancel).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([HOST, GITHUB]);
    const [crawled, moved] = state.downloaded.mock.calls.map(([token]) => token);
    expect(moved).not.toBe(crawled);
  });

  // The library reopens its temporary file by name when a request answers, so one left waiting
  // empties the next download's file (the late-answer fault found in review).
  it("stops a request our host never answered before the next download, and leaves one that answered", async () => {
    const requests: { answer: (response: object) => void; abort: ReturnType<typeof vi.fn> }[] = [];
    state.requested.mockImplementation((_options, answer) => {
      const request = { answer, abort: vi.fn() };
      requests.push(request);
      return request;
    });
    for (const answers of [false, true]) {
      requests.length = 0;
      const answered = vi.fn();
      const letGo = new AbortController();
      const { run } = await download(async () => {
        state.engine.httpExecutor.createRequest({}, answered);
        if (answers) requests[0]?.answer({ statusCode: 200 });
        letGo.abort();
        throw new Error("cancelled");
      }, letGo.signal);
      await expect(run).rejects.toThrow("cancelled");
      expect(requests).toHaveLength(1);
      expect(answered.mock.calls).toEqual(answers ? [[{ statusCode: 200 }]] : []);
      expect(requests[0]?.abort).toHaveBeenCalledTimes(answers ? 0 : 1);
    }
  });
});
