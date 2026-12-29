import { constants } from "node:os";
import { app } from "electron";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  FROM_INSTALLED_ARG,
  followInstall,
  leftForInstalledCopy,
  runsReplacedCopy,
} from "./installedCopy";

vi.mock("electron", () => ({ app: { isPackaged: true, relaunch: vi.fn(), exit: vi.fn() } }));
vi.mock("../core/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../core/platform")>()),
  hostPlatform: () => "darwin",
}));
// A Mac that always says this program's file is deleted, while the installed app stands in place.
vi.mock("koffi", () => ({
  default: { load: () => ({ func: () => () => 0 }), errno: () => constants.errno.ENOENT },
}));

const argv = process.argv;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  process.argv = argv;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

// INF-20987, its review: a Mac that misreads its files starts the app again once, never in a loop.
it("starts the installed copy once, however wrong the reading stays", async () => {
  const replaced = vi.fn();
  process.argv = ["Infinitary", "infinitary://open"];
  expect(await leftForInstalledCopy()).toBe(true);
  expect(app.exit).toHaveBeenCalledTimes(1);
  expect(runsReplacedCopy()).toBe(true);
  followInstall(replaced);
  vi.advanceTimersByTime(5_000);
  expect(replaced).toHaveBeenCalledTimes(1);

  const args = vi.mocked(app.relaunch).mock.calls[0]?.[0]?.args ?? [];
  expect(args).toEqual(["infinitary://open", FROM_INSTALLED_ARG]);

  // The copy that start opens, reading its files just as wrongly.
  process.argv = ["Infinitary", ...args];
  expect(await leftForInstalledCopy()).toBe(false);
  expect(runsReplacedCopy()).toBe(false);
  followInstall(replaced);
  vi.advanceTimersByTime(180_000);
  expect(app.relaunch).toHaveBeenCalledTimes(1);
  expect(app.exit).toHaveBeenCalledTimes(1);
  expect(replaced).toHaveBeenCalledTimes(1);
});
