import { setCurrentLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import type { UpdateInstallOptions, UpdateInstallResult, UpdateStatus } from "@shared/update";
import { UPDATE_PROBLEMS } from "@shared/updateWords";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { createHomeUpdates, type UpdatingWindow } from "./homeUpdate";
import { createInstalledUpdateChecker, type UpdateChecker } from "./updateChecker";

// INF-4012's direction 1, which the captain chose with "1 and 2 together": a paired phone or Mac
// sees the first mate's computer's update and presses Update or Update later. It offers only what
// that computer's own Version row offers, and runs that computer's own install, which saves the
// crew's work first (docs/view.md, "Updating the first mate's computer").

function macStatus(extra: Partial<UpdateStatus> = {}): UpdateStatus {
  return {
    currentVersion: "0.7.2-alpha.577",
    channel: "alpha",
    latestVersion: "0.7.2-alpha.590",
    updateAvailable: true,
    releaseUrl: null,
    upgradeCommand: "",
    install: { asksPassword: false, restarts: true },
    phase: "idle",
    ...extra,
  };
}

function updater(initial: UpdateStatus) {
  let status = initial;
  let end: (result: UpdateInstallResult) => void = () => {};
  const install = vi.fn(
    () =>
      new Promise<UpdateInstallResult>((resolve) => {
        end = resolve;
      }),
  );
  const later = vi.fn(async () => status);
  const updates: UpdateChecker = {
    getStatus: async () => status,
    checkNow: async () => status,
    openReleasePage: async () => {},
    install,
    later,
  };
  return {
    updates,
    install,
    later,
    move: (next: Partial<UpdateStatus>) => {
      status = { ...status, ...next };
    },
    end: (result: UpdateInstallResult) => end(result),
  };
}

const stops = () => ({ tasks: ["Fix the flaky test"], jobs: 2 });

describe("the first mate's computer's update, as a paired view sees it", () => {
  afterEach(() => setCurrentLanguage("en"));

  it("offers only what that computer's own Version row offers", async () => {
    // Homebrew: the updater offers no install, so the view is told it happens at the computer.
    const brew = createHomeUpdates({
      updates: updater(macStatus({ install: undefined, upgradeCommand: "brew upgrade" })).updates,
      stops,
    });
    expect(await brew.status()).toMatchObject({
      step: "elsewhere",
      offered: null,
      problem: m.viewHomeUpdateAtComputer(),
    });
    // A Linux package that asks for a password installs only at the computer.
    const password = createHomeUpdates({
      updates: updater(macStatus({ install: { asksPassword: true } })).updates,
      stops,
    });
    expect(await password.status()).toMatchObject({
      step: "elsewhere",
      offered: null,
      problem: m.viewHomeUpdateAsksPassword(),
    });
    const mac = createHomeUpdates({ updates: updater(macStatus()).updates, stops });
    expect(await mac.status()).toEqual({
      version: "0.7.2-alpha.577",
      channel: "alpha",
      offered: "0.7.2-alpha.590",
      step: "offered",
      waitingFor: [],
      stops: { tasks: ["Fix the flaky test"], jobs: 2 },
      problem: null,
      channelChoice: false,
    });
  });

  // The ask: the update's problems read in the app's language. A view or a phone shows the
  // problem as it comes, so the computer that updates words it.
  it("tells a view why it cannot update from afar in this computer's language", async () => {
    setCurrentLanguage("de");
    const unknown = createHomeUpdates({
      updates: updater(
        macStatus({ install: undefined, problem: UPDATE_PROBLEMS.unknownInstallation }),
      ).updates,
      stops,
    });
    expect((await unknown.status()).problem).toMatch(
      /^Infinitary konnte nicht feststellen, wie diese Kopie installiert wurde\./,
    );
  });

  it("calls a check that could not reach the releases no failed update", async () => {
    const offline = createHomeUpdates({
      updates: updater(macStatus({ phase: "error", problem: UPDATE_PROBLEMS.checkFailed })).updates,
      stops,
    });
    expect(await offline.status()).toMatchObject({ step: "offered", problem: null });
    const nothingKnown = createHomeUpdates({
      updates: updater(
        macStatus({
          updateAvailable: false,
          latestVersion: null,
          phase: "error",
          problem: UPDATE_PROBLEMS.checkFailed,
        }),
      ).updates,
      stops,
    });
    expect(await nothingKnown.status()).toMatchObject({ step: "current", offered: null });
  });

  it("says why a computer whose copy is unconfirmed offers nothing, never that it is up to date (#1605)", async () => {
    const unconfirmed = createInstalledUpdateChecker({
      app: {
        version: "0.7.2-alpha.577",
        packaged: true,
        userDataDir: scratchDir("infinitary-home-update-unconfirmed-"),
        platform: "darwin",
      },
      macDriver: {
        installation: { kind: "unknown" },
        check: async () => ({
          version: "0.7.2-alpha.590",
          releaseUrl: "https://example.invalid/590",
        }),
        checkVersion: async (version) => ({ version, releaseUrl: "https://example.invalid" }),
        download: async () => {},
        install: async () => {},
      },
      openExternal: () => {},
    });
    const home = createHomeUpdates({ updates: unconfirmed, stops });
    expect(await home.status()).toMatchObject({
      step: "elsewhere",
      offered: null,
      problem: UPDATE_PROBLEMS.unknownInstallation,
    });
    expect(await home.install("the phone")).toMatchObject({ step: "elsewhere", offered: null });
  });

  it("starts nothing when nothing newer is offered", async () => {
    const mac = updater(macStatus({ updateAvailable: false, latestVersion: "0.7.2-alpha.577" }));
    const home = createHomeUpdates({ updates: mac.updates, stops });
    expect(await home.install("the phone")).toMatchObject({ step: "current", offered: null });
    expect(mac.install).not.toHaveBeenCalled();
  });

  it("runs the computer's own install for the view, says what it waits for, and keeps how it failed", async () => {
    const mac = updater(macStatus());
    const asked = vi.fn();
    const home = createHomeUpdates({ updates: mac.updates, stops, asked });
    // The install answers before the updater moves: the view sees it starting and keeps reading.
    expect(await home.install("the phone")).toMatchObject({ step: "starting" });
    expect(mac.install).toHaveBeenCalledTimes(1);
    // The computer's own window hears who started it, so someone there can choose Update later.
    expect(asked).toHaveBeenCalledWith("the phone");
    expect(await home.own()).toMatchObject({ askedFrom: "the phone" });
    // A second press while it runs starts nothing twice.
    mac.move({ work: { state: "saving", tasks: ["Fix the flaky test"] } });
    expect(await home.install("the phone")).toMatchObject({
      step: "saving",
      waitingFor: ["Fix the flaky test"],
    });
    expect(mac.install).toHaveBeenCalledTimes(1);
    mac.move({ work: undefined, phase: "idle" });
    mac.end({ ok: false, problem: "The download could not be verified." });
    await vi.waitFor(async () =>
      expect(await home.status()).toMatchObject({
        step: "failed",
        offered: "0.7.2-alpha.590",
        problem: "The download could not be verified.",
      }),
    );
    expect((await home.own()).askedFrom).toBeUndefined();
    // Someone at the computer presses Update and restart: its notice and every view follow that
    // install, never the remote one's old failure.
    mac.move({ phase: "downloading", percent: 40 });
    expect(await home.own()).toMatchObject({ phase: "downloading", percent: 40 });
    expect(await home.status()).toMatchObject({ step: "downloading", problem: null });
    mac.move({ phase: "idle", percent: undefined });
    expect(await home.status()).toMatchObject({ step: "offered", problem: null });
  });

  it("counts Update later at the computer as no failure", async () => {
    const mac = updater(macStatus());
    const home = createHomeUpdates({ updates: mac.updates, stops });
    await home.install("the phone");
    mac.end({ ok: false, problem: "Update later", later: true });
    await vi.waitFor(async () => expect((await home.own()).askedFrom).toBeUndefined());
    expect(await home.status()).toMatchObject({ step: "offered", problem: null });
    await home.later();
    expect(mac.later).toHaveBeenCalledTimes(1);
  });
});

// INF-14651's plan, the captain's "the first mate update flow ... doesn't even
// allow manual checking for update": a window controlling this computer
// checks its release source now and changes its channel, as its own rows do.
describe("checking and choosing the channel of the first mate's computer from a view", () => {
  it("reads the release source now and says when it last answered", async () => {
    const mac = updater(macStatus({ checkedAt: 1_000 }));
    const checkNow = vi.fn(async () => {
      mac.move({ checkedAt: 2_000, latestVersion: "0.7.2-alpha.600" });
      return mac.updates.getStatus();
    });
    const home = createHomeUpdates({ updates: { ...mac.updates, checkNow }, stops });
    expect(await home.check()).toMatchObject({ offered: "0.7.2-alpha.600", checkedAt: 2_000 });
    expect(checkNow).toHaveBeenCalledTimes(1);
  });

  it("changes the channel only where its own Update channel row offers the choice", async () => {
    const mac = updater(macStatus({ channelChoice: true }));
    const setChannel = vi.fn(async (next: "stable" | "alpha") => {
      mac.move({ channel: next });
      return mac.updates.getStatus();
    });
    const home = createHomeUpdates({ updates: { ...mac.updates, setChannel }, stops });
    expect(await home.channel("stable")).toMatchObject({ channel: "stable", channelChoice: true });
    expect(setChannel).toHaveBeenCalledWith("stable");
    mac.move({ channelChoice: false });
    expect(await home.channel("alpha")).toMatchObject({ channel: "stable", channelChoice: false });
    expect(setChannel).toHaveBeenCalledTimes(1);
  });
});

// INF-12012 (INF-12006's approved allowed-once route, part C): a Linux package
// whose update asks for a password names the one line that ends that, and
// once it stands its Update works from any app open elsewhere.
describe("a Linux package's update, from a paired view", () => {
  const LINE = "sudo /opt/infinitary/resources/updater/infinitary-allow-updates on";

  it("names the one line while it asks for a password, then offers Update from here", async () => {
    const deb = updater(
      macStatus({ install: { asksPassword: true }, passwordFree: { on: false, line: LINE } }),
    );
    const home = createHomeUpdates({ updates: deb.updates, stops });
    expect(await home.status()).toMatchObject({
      step: "elsewhere",
      offered: null,
      problem: m.viewHomeUpdateAsksPassword(),
      passwordLine: LINE,
    });
    deb.move({ install: { asksPassword: false }, passwordFree: { on: true, line: LINE } });
    const allowed = await home.status();
    expect(allowed).toMatchObject({ step: "offered", offered: "0.7.2-alpha.590" });
    expect(allowed.passwordLine).toBeUndefined();
  });
});

describe("a Mac whose first mate a command started", () => {
  function besideWindow(comes: boolean) {
    let open = false;
    const ask = vi.fn(
      async (
        _step: "status" | "install" | "later" | "check",
        _from?: string,
        _options?: UpdateInstallOptions,
      ) => macStatus(),
    );
    const channel = vi.fn(async (next: "stable" | "alpha") => macStatus({ channel: next }));
    const window: UpdatingWindow = {
      open: () => open,
      ask,
      channel,
      checks: () => true,
      start: vi.fn(() => {
        if (comes) setTimeout(() => (open = true), 5);
      }),
    };
    return { window, ask };
  }

  it("opens its closed window and asks it to install, naming the view", async () => {
    const mac = updater(macStatus());
    const { window, ask } = besideWindow(true);
    const home = createHomeUpdates({ updates: mac.updates, window, stops, windowEveryMs: 1 });
    expect(await home.install("the phone")).toMatchObject({ step: "starting" });
    expect(window.start).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(ask).toHaveBeenCalledWith("install", "the phone"));
    // The first mate never installs the copy itself: only the window does.
    expect(mac.install).not.toHaveBeenCalled();
  });

  // The window installs from its own reading of the releases and the channel, so INF-14651's check
  // and channel change reach it, never only the first mate's own updater.
  it("has its open window check and follow the channel, and itself once a window from before is open", async () => {
    const mac = updater(macStatus({ checkedAt: 1_000, channelChoice: true }));
    const checkNow = vi.fn(async () => macStatus({ checkedAt: 3_000 }));
    const setChannel = vi.fn(async () => macStatus());
    let shown = macStatus({ checkedAt: 1_000, channelChoice: true });
    let answers = true;
    const window: UpdatingWindow = {
      open: () => true,
      ask: async (step) => {
        if (step === "check") shown = { ...shown, checkedAt: 2_000 };
        return shown;
      },
      channel: async (next) => {
        shown = { ...shown, channel: next };
        return shown;
      },
      checks: () => answers,
    };
    const home = createHomeUpdates({
      updates: { ...mac.updates, checkNow, setChannel },
      window,
      stops,
    });
    expect((await home.check()).checkedAt).toBe(2_000);
    expect(checkNow).not.toHaveBeenCalled();
    expect(await home.channel("stable")).toMatchObject({ channel: "stable", channelChoice: true });
    answers = false;
    expect(await home.check()).toMatchObject({ checkedAt: 3_000, channelChoice: false });
    expect((await home.channel("alpha")).channel).toBe("stable");
    expect(setChannel).toHaveBeenCalledTimes(1);
  });

  it("says the update did not start when the window never opens", async () => {
    const mac = updater(macStatus());
    const { window, ask } = besideWindow(false);
    const home = createHomeUpdates({
      updates: mac.updates,
      window,
      stops,
      windowWaitMs: 20,
      windowEveryMs: 1,
    });
    await home.install("the phone");
    await vi.waitFor(async () =>
      expect(await home.status()).toMatchObject({
        step: "failed",
        problem: m.viewHomeUpdateNoWindow(),
      }),
    );
    expect(ask).not.toHaveBeenCalledWith("install", expect.anything());
    expect(mac.install).not.toHaveBeenCalled();
  });
});
