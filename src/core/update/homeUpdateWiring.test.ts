import { describe, expect, it, vi } from "vitest";
import { wiredHomeUpdates } from "../../../tests/helpers/homeUpdateWired";
import { saveMacUpdateChannel } from "./macUpdates";

// INF-7992's approved plan: a paired view's Update reaches the window beside
// this Mac's first mate as an install, the same one Update there asks.
describe("a paired view's update of this Mac", () => {
  it("asks the window to install as before on a plain Update", async () => {
    const { handlers, installs, openWindow } = wiredHomeUpdates();
    openWindow();
    await handlers["inf:home-update:install"]();
    expect(installs()).toEqual([{ kind: "update", step: "install" }]);
  });
});

// Intent: the approved plan for outside request #679, "the first mate can say a
// newer version may have it", on the Mac it came from: opening the app there
// starts the first mate by a command, and the window beside it does the checking.
describe("what a first mate a command started knows of its own updates", () => {
  it("names the version its window found, with no read of its own", async () => {
    const { updateChecker, openWindow, homeRead } = wiredHomeUpdates();
    expect(updateChecker.known()).toEqual({ channel: "alpha", offered: null });
    openWindow();
    await vi.waitFor(() =>
      expect(updateChecker.known()).toEqual({ channel: "alpha", offered: "0.8.14" }),
    );
    expect(homeRead).not.toHaveBeenCalled();
  });

  it("asks the window again each hour, and never for telling what it knows", async () => {
    const { updateChecker, openWindow, asked, shown, pass } = wiredHomeUpdates();
    openWindow();
    await vi.waitFor(() => expect(updateChecker.known()?.offered).toBe("0.8.14"));
    shown.latestVersion = "0.8.15";
    pass(59);
    expect(updateChecker.known()).toEqual({ channel: "alpha", offered: "0.8.14" });
    expect(asked).toHaveLength(1);
    pass(1);
    await vi.waitFor(() =>
      expect(updateChecker.known()).toEqual({ channel: "alpha", offered: "0.8.15" }),
    );
    expect(asked).toHaveLength(2);
  });

  it("follows a channel changed in the window, dropping the other channel's offer at once", async () => {
    const { updateChecker, openWindow, shown, dataRoot, pass } = wiredHomeUpdates();
    openWindow();
    await vi.waitFor(() => expect(updateChecker.known()?.offered).toBe("0.8.14"));
    // As the window's own Update channel row does: saved to disk, then its checker reads Stable.
    saveMacUpdateChannel(dataRoot, "stable");
    Object.assign(shown, { channel: "stable", latestVersion: "0.8.13" });
    expect(updateChecker.known()).toEqual({ channel: "stable", offered: null });
    pass(1);
    await vi.waitFor(() =>
      expect(updateChecker.known()).toEqual({ channel: "stable", offered: "0.8.13" }),
    );
  });
});
