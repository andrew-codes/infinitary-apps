import { autoUpdater } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MacUpdateNoAnswer } from "../../core/update/macUpdateFailures";
import { STAGING_ANSWER_MS } from "./macStagingLimit";
import { createMacUpdateDriver } from "./macUpdates";

// A MacBook's row said Restarting with no end: Squirrel gave no answer in an app whose bundle
// had been moved away, and the install waited on it forever.

const state = vi.hoisted(() => ({ version: "0.5.0-alpha.10", quit: vi.fn() }));
vi.mock("../installedCopy", () => ({ runsReplacedCopy: () => false }));
vi.mock("./macInstallation", () => ({ readMacInstallation: () => ({ kind: "direct" }) }));
vi.mock("node:fs/promises", () => ({ access: async () => {}, rm: async () => {} }));
vi.mock("node:os", () => ({ release: () => "24.6.0" }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    app: {
      isPackaged: true,
      isInApplicationsFolder: () => true,
      getPath: () => "/Users/someone/Library/Application Support/infinitary",
    },
    autoUpdater: Object.assign(new EventEmitter(), { checkForUpdates: vi.fn() }),
    session: { fromPartition: vi.fn() },
  };
});
vi.mock("electron-updater", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    Provider: class {},
    CancellationToken: class {
      cancel() {}
    },
    MacUpdater: class extends EventEmitter {
      httpExecutor = { createRequest: vi.fn() };
      checkForUpdates = async () => ({
        isUpdateAvailable: true,
        updateInfo: {
          version: state.version,
          files: [
            {
              url: `https://downloads.getinfinitary.com/releases/v${state.version}/Infinitary-${state.version}-universal.zip`,
              sha512: "published",
            },
          ],
        },
      });
      downloadUpdate = async () => [];
      quitAndInstall = state.quit;
    },
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  state.version = "0.5.0-alpha.10";
  vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
});

/** Checks and downloads the newest version, as the core does before each try. */
async function downloaded(driver: ReturnType<typeof createMacUpdateDriver>): Promise<string> {
  const offer = await driver.check("alpha");
  if (!offer) throw new Error("fixture must offer the next alpha");
  await driver.download(offer, vi.fn(), new AbortController().signal);
  return offer.version;
}

/** A driver whose install got no answer from Squirrel in the whole wait. */
async function unanswered() {
  // No install here gets as far as the app's shutdown.
  const driver = createMacUpdateDriver(vi.fn() as never);
  const version = await downloaded(driver);
  vi.useFakeTimers();
  const ended = vi.fn();
  driver.install(version, () => true).then(ended, ended);
  await vi.advanceTimersByTimeAsync(STAGING_ANSWER_MS - 1);
  expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
  expect(ended).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(ended).toHaveBeenCalledWith(expect.any(MacUpdateNoAnswer));
  vi.useRealTimers();
  return { driver, version };
}

it("ends an install macOS never answers after the wait, with the app running and nothing listening", async () => {
  await unanswered();
  expect(state.quit).not.toHaveBeenCalled();
  expect(autoUpdater.listenerCount("error")).toBe(0);
  expect(autoUpdater.listenerCount("update-downloaded")).toBe(0);
});

it("stages the same version again when asked, and any version once that was answered", async () => {
  const { driver, version } = await unanswered();
  vi.mocked(autoUpdater.checkForUpdates).mockImplementation(() => {
    autoUpdater.emit("update-downloaded");
  });
  /** Someone comes back while Squirrel stages, so the staged app stays open. */
  const staged = (wanted: string) => {
    const nobodyHere = [true, false];
    return driver.install(wanted, () => nobodyHere.shift() ?? false);
  };
  expect(await downloaded(driver)).toBe(version);
  vi.useFakeTimers();
  expect(await staged(version)).toBe("staged");
  // The app stays open past the wait: an answered staging must not count as unanswered.
  await vi.advanceTimersByTimeAsync(STAGING_ANSWER_MS);
  vi.useRealTimers();
  state.version = "0.5.0-alpha.11";
  expect(await staged(await downloaded(driver))).toBe("staged");
  expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(3);
});

it("stages no other version, whose answer the late one could be taken for", async () => {
  const { driver } = await unanswered();
  state.version = "0.5.0-alpha.11";
  const newer = await downloaded(driver);
  await expect(driver.install(newer, () => true)).rejects.toBeInstanceOf(MacUpdateNoAnswer);
  expect(autoUpdater.checkForUpdates).toHaveBeenCalledTimes(1);
  expect(state.quit).not.toHaveBeenCalled();
});
