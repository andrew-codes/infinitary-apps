import type { AppFollowReport, AppFollowResult } from "@shared/appFollow";
import { setCurrentLanguage } from "@shared/i18n/current";
import * as m from "@shared/i18n/messages.generated";
import type { UpdateInstallResult, UpdateStatus } from "@shared/update";
import { UPDATE_PROBLEMS } from "@shared/updateWords";
import { describe, expect, it, vi } from "vitest";
import { AppFollowsHome } from "./appFollowsHome";
import type { UpdateChecker } from "./updateChecker";

// INF-5372's plan, piece 2: the app on another computer updates "by itself" to "the home's
// version" while nobody uses it, and the captain's "i think we should still provide a manual
// update flow in the devices view" starts it again at once, though after the words left there
// (the captain's "start the update now; restart after the draft is resolved").

const status = (currentVersion: string, more: Partial<UpdateStatus> = {}): UpdateStatus => ({
  currentVersion,
  channel: "stable",
  latestVersion: null,
  updateAvailable: false,
  releaseUrl: null,
  upgradeCommand: "",
  ...more,
});

/** An administrator's policy file that keeps this computer on Stable (docs/managed-policy.md). */
const STABLE_LOCK: Pick<UpdateStatus, "channel" | "channelLock"> = {
  channel: "stable",
  channelLock: {
    sources: [
      { kind: "file", location: "/Library/Application Support/Infinitary/managed-policy.json" },
    ],
  },
};

function app(
  options: {
    own?: string;
    home?: string | null;
    nobody?: boolean;
    locked?: boolean;
    hearsPolicy?: boolean;
    hearsHomeFirst?: boolean;
    /** A Windows window whose work keeps no copy of its own yet: `whenFollowable` answers once it does. */
    copyLater?: boolean;
  } = {},
) {
  // Someone at it: a window in front, or words typed there and not sent.
  let front = !(options.nobody ?? false);
  let words = false;
  let home = options.home === undefined ? "0.8.4-alpha.649" : options.home;
  const told: AppFollowReport[] = [];
  let ready: (result: AppFollowResult) => void = () => {};
  const follow = vi.fn<NonNullable<UpdateChecker["follow"]>>(
    () => new Promise((resolve) => (ready = resolve)),
  );
  const install = vi.fn<NonNullable<UpdateChecker["installFollowed"]>>(
    // A release quits to start again and never answers.
    () => new Promise<UpdateInstallResult>(() => {}),
  );
  const unfollow = vi.fn();
  let copyKept: (() => void) | null = null;
  const stopLook = vi.fn(() => {
    copyKept = null;
  });
  const whenFollowable = vi.fn((ready: () => void) => {
    copyKept = ready;
    return stopLook;
  });
  /** Each wait before a try again, by its length; the test lets it pass. */
  const waits: { ms: number; run: () => void; stopped: boolean }[] = [];
  const own = () => status(options.own ?? "0.8.3", options.locked ? STABLE_LOCK : {});
  const updates: UpdateChecker = {
    getStatus: async () => own(),
    checkNow: async () => own(),
    openReleasePage: async () => {},
    // Only the followed version installs; the channel's install is never used.
    install: async () => {
      throw new Error("the channel's newest is never installed when following");
    },
    follow,
    installFollowed: install,
    unfollow,
    ...(options.copyLater ? { whenFollowable } : {}),
  };
  const follows = new AppFollowsHome({
    updates,
    homeVersion: async () => home,
    tell: (report) => told.push(report),
    nobodyHere: () => !front && !words,
    wordsLeft: () => words,
    ...(options.hearsPolicy === undefined
      ? {}
      : { hearsPolicy: () => options.hearsPolicy === true }),
    ...(options.hearsHomeFirst === undefined
      ? {}
      : { hearsHomeFirst: () => options.hearsHomeFirst === true }),
    every: () => () => {},
    after: (ms, run) => {
      const wait = { ms, run, stopped: false };
      waits.push(wait);
      return () => {
        wait.stopped = true;
      };
    },
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    follows,
    told,
    waits,
    /** The wait running now ends, as its time passing would end it. */
    pass: async () => {
      const wait = waits.at(-1);
      if (!wait || wait.stopped) throw new Error("no wait runs now");
      wait.stopped = true;
      wait.run();
      await settle();
    },
    follow,
    install,
    unfollow,
    settle,
    ready: async (result: AppFollowResult) => {
      ready(result);
      await settle();
    },
    leave: () => {
      front = false;
      words = false;
    },
    back: () => {
      front = true;
    },
    type: () => {
      words = true;
    },
    send: () => {
      words = false;
    },
    homeRuns: (version: string) => {
      home = version;
    },
    whenFollowable,
    stopLook,
    /** The work here kept its copy: the look `whenFollowable` keeps calls back, as the real one does once. */
    keepCopy: async () => {
      const ready = copyKept;
      copyKept = null;
      ready?.();
      await settle();
    },
  };
}

describe("an app following the version of the computer it controls", () => {
  it("gets the home's version, waits while someone uses it, then starts again once nobody does", async () => {
    const a = app();
    a.follows.connected();
    await a.settle();
    expect(a.follow).toHaveBeenCalledWith("0.8.4-alpha.649");
    await a.ready({ ok: true });
    expect(a.install).not.toHaveBeenCalled();
    expect(a.told.map((report) => report.step)).toEqual(["getting", "waiting"]);
    a.leave();
    a.follows.noticed();
    await a.settle();
    expect(a.install).toHaveBeenCalledTimes(1);
    expect(a.install.mock.calls[0]?.[0]).toBe("0.8.4-alpha.649");
    expect(a.told.at(-1)).toEqual({ version: "0.8.4-alpha.649", step: "restarting" });
    // Before it quits, the install asks again whether anybody came back.
    const stillWanted = a.install.mock.calls[0]?.[1];
    expect(stillWanted?.()).toBe(true);
    a.back();
    expect(stillWanted?.()).toBe(false);
  });

  it("starts again as soon as the version is here after Update app, even with a window in front", async () => {
    const a = app();
    a.follows.askedNow();
    await a.settle();
    await a.ready({ ok: true });
    expect(a.install).toHaveBeenCalledTimes(1);
    expect(a.told.map((report) => report.step)).toEqual(["getting", "restarting"]);
    // Asked from the row, it quits with a window in front, but not over words typed since.
    const stillWanted = a.install.mock.calls[0]?.[1];
    expect(stillWanted?.()).toBe(true);
    a.type();
    expect(stillWanted?.()).toBe(false);
  });

  it("gets the version at once after Update app, and starts again only once the words left there are sent", async () => {
    const a = app();
    a.type();
    a.follows.askedNow();
    await a.settle();
    await a.ready({ ok: true });
    expect(a.install).not.toHaveBeenCalled();
    // The row says the press waits only for the words there.
    expect(a.told.at(-1)).toEqual({ version: "0.8.4-alpha.649", step: "waiting", pressed: true });
    // The words are sent, and a window is still in front: the press still holds.
    a.send();
    a.follows.noticed();
    await a.settle();
    expect(a.install).toHaveBeenCalledTimes(1);
    expect(a.told.at(-1)).toMatchObject({ step: "restarting" });
  });

  it("holds Update app pressed while the version already waits, until the words left there are sent", async () => {
    const a = app();
    a.type();
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: true });
    expect(a.told.at(-1)).toEqual({ version: "0.8.4-alpha.649", step: "waiting" });
    // The row shows Update app on that waiting step: the press installs nothing over the words,
    // and the row hears that it now waits only for them.
    a.follows.askedNow();
    await a.settle();
    expect(a.install).not.toHaveBeenCalled();
    expect(a.told.at(-1)).toEqual({ version: "0.8.4-alpha.649", step: "waiting", pressed: true });
    // The words are sent, and a window is still in front: the press still holds.
    a.send();
    a.follows.noticed();
    await a.settle();
    expect(a.install).toHaveBeenCalledTimes(1);
    expect(a.install.mock.calls[0]?.[0]).toBe("0.8.4-alpha.649");
    expect(a.told.at(-1)).toMatchObject({ step: "restarting" });
  });

  it("keeps the Update app press when its install kept the app running, and starts again once asked again", async () => {
    const a = app();
    a.install.mockImplementationOnce(async () => ({
      ok: false,
      problem: "Update later.",
      later: true,
    }));
    a.follows.askedNow();
    await a.settle();
    // The install answered later, as one that found someone back at the app does.
    await a.ready({ ok: true });
    expect(a.install).toHaveBeenCalledTimes(1);
    expect(a.told.at(-1)).toMatchObject({ step: "waiting" });
    a.follows.noticed();
    await a.settle();
    expect(a.install).toHaveBeenCalledTimes(2);
  });

  it("lets an Update app press go with a catching up that failed, so a later one waits for nobody", async () => {
    const a = app();
    a.follows.askedNow();
    await a.settle();
    await a.ready({ ok: false, failed: "The download stopped." });
    expect(a.told.at(-1)).toMatchObject({ step: "getting", percent: 0 });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: true });
    expect(a.install).not.toHaveBeenCalled();
    expect(a.told.at(-1)).toMatchObject({ step: "waiting" });
  });

  it("reads the home's version again at each connection and follows its newer one", async () => {
    const a = app();
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: true });
    a.homeRuns("0.8.4-alpha.650");
    a.follows.connected();
    await a.settle();
    expect(a.follow).toHaveBeenLastCalledWith("0.8.4-alpha.650");
    await a.ready({ ok: true });
    a.leave();
    a.follows.noticed();
    await a.settle();
    expect(a.install.mock.calls.map((call) => call[0])).toEqual(["0.8.4-alpha.650"]);
  });

  it("ends what a connection started once it goes or another comes, then reads the home's version again", async () => {
    const a = app({ nobody: true });
    a.follows.connected();
    await a.settle();
    // A new connection while the download runs: the old one's version neither installs nor waits.
    a.homeRuns("0.8.4-alpha.650");
    a.follows.connected();
    await a.ready({ ok: true });
    expect(a.install).not.toHaveBeenCalled();
    expect(a.told.map((report) => report.step)).toEqual(["getting", "getting"]);
    expect(a.follow).toHaveBeenLastCalledWith("0.8.4-alpha.650");
    await a.ready({ ok: true });
    expect(a.install.mock.calls.map((call) => call[0])).toEqual(["0.8.4-alpha.650"]);
    // The connection goes during the install: it is no longer wanted before it quits.
    const stillWanted = a.install.mock.calls[0]?.[1];
    expect(stillWanted?.()).toBe(true);
    a.follows.lost();
    expect(stillWanted?.()).toBe(false);
  });

  it("tries a newer connection's version only once an install resumed from waiting has ended", async () => {
    const a = app();
    let saved: (result: UpdateInstallResult) => void = () => {};
    a.install.mockImplementationOnce(() => new Promise((resolve) => (saved = resolve)));
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: true });
    expect(a.told.at(-1)?.step).toBe("waiting");
    // Nobody uses it now: the install starts and saves the crew's work.
    a.leave();
    a.follows.noticed();
    await a.settle();
    expect(a.install).toHaveBeenCalledTimes(1);
    // A new connection meanwhile reads nothing until that install ends.
    a.homeRuns("0.8.4-alpha.650");
    a.follows.connected();
    await a.settle();
    expect(a.follow).toHaveBeenCalledTimes(1);
    saved({ ok: false, problem: "Saving work", later: true });
    await a.settle();
    expect(a.follow).toHaveBeenLastCalledWith("0.8.4-alpha.650");
    await a.ready({ ok: true });
    expect(a.install.mock.calls.map((call) => call[0])).toEqual([
      "0.8.4-alpha.649",
      "0.8.4-alpha.650",
    ]);
  });

  it("says why a copy that only refuses cannot follow, in its own reason", async () => {
    const told: AppFollowReport[] = [];
    const follows = new AppFollowsHome({
      updates: {
        getStatus: async () => status("0.8.3"),
        checkNow: async () => status("0.8.3"),
        openReleasePage: async () => {},
        install: async () => ({ ok: false, problem: "no" }),
        follow: async () => ({ ok: false, reason: "package-manager" }),
      },
      homeVersion: async () => "0.8.4",
      tell: (report) => told.push(report),
      nobodyHere: () => true,
      wordsLeft: () => false,
      every: () => () => {},
    });
    follows.connected();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(told.at(-1)).toEqual({ version: "0.8.4", step: "cannot", reason: "package-manager" });
  });

  it("stops following once it no longer controls that home, or the home runs its version", async () => {
    const a = app();
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: true });
    a.homeRuns("0.8.3");
    a.follows.connected();
    await a.settle();
    expect(a.unfollow).toHaveBeenCalledTimes(1);
    a.follows.dispose();
    expect(a.unfollow).toHaveBeenCalledTimes(2);
    a.leave();
    a.follows.noticed();
    await a.settle();
    expect(a.install).not.toHaveBeenCalled();
  });

  // The plan's piece 2 (docs/view.md, "Several first mates"): only the shown first mate's link
  // follows its version, so one stepping aside lets the updater go, and ending one in the
  // background leaves alone the version the shown one's follower is getting.
  it("lets the version go when its first mate steps aside, and leaves the updater alone when ended in the background", async () => {
    const a = app();
    a.follows.connected();
    await a.settle();
    expect(a.follow).toHaveBeenCalledWith("0.8.4-alpha.649");
    a.follows.stepAside();
    expect(a.unfollow).toHaveBeenCalledTimes(1);
    // Its download ends after it stepped aside: nothing installs and the home hears nothing more.
    const told = a.told.length;
    await a.ready({ ok: true });
    a.leave();
    a.follows.noticed();
    await a.settle();
    expect(a.install).not.toHaveBeenCalled();
    expect(a.told).toHaveLength(told);
    a.follows.dispose(false);
    expect(a.unfollow).toHaveBeenCalledTimes(1);
  });

  // INF-9801's F9: a first mate kept in the background never starts this app over.
  it("starts no fresh catching up after stepping aside, even when a connection came while its download ran", async () => {
    const a = app({ nobody: true });
    a.follows.connected();
    await a.settle();
    a.follows.connected();
    a.follows.stepAside();
    await a.ready({ ok: true });
    await a.settle();
    await a.ready({ ok: true });
    await a.settle();
    expect(a.follow).toHaveBeenCalledTimes(1);
    expect(a.install).not.toHaveBeenCalled();
  });

  it("does nothing while it runs the home's version or a newer one", async () => {
    const a = app({ own: "0.8.4-alpha.649" });
    a.follows.connected();
    await a.settle();
    expect(a.follow).not.toHaveBeenCalled();
    expect(a.told).toEqual([]);
  });

  it("tells the home it cannot, and why, so the home's card asks for it there", async () => {
    const a = app();
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, reason: "package-manager" });
    expect(a.told.at(-1)).toEqual({
      version: "0.8.4-alpha.649",
      step: "cannot",
      reason: "package-manager",
    });
    expect(a.install).not.toHaveBeenCalled();
  });

  // The ask: the update's problems read in the app's language. The home's rows show the problem as
  // it comes, so this app words it.
  it("tells the home why this copy cannot be replaced in this app's language", async () => {
    setCurrentLanguage("de");
    try {
      const a = app();
      a.follows.connected();
      await a.settle();
      await a.ready({ ok: false, reason: "installation", problem: UPDATE_PROBLEMS.unwritable });
      expect(a.told.at(-1)?.problem).toMatch(/^Infinitary kann diese Kopie nicht ersetzen\./);
    } finally {
      setCurrentLanguage("en");
    }
  });

  // The captain's rule: the home updates first on a click, and the other computers then catch up.
  it("asks the home to update first when its package manager would install past the home", async () => {
    const a = app({ hearsHomeFirst: true });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, reason: "home-first" });
    expect(a.told.at(-1)).toEqual({
      version: "0.8.4-alpha.649",
      step: "cannot",
      reason: "home-first",
    });
  });

  it("tells an older home the package-manager reason in place of home-first", async () => {
    const a = app({ hearsHomeFirst: false });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, reason: "home-first" });
    expect(a.told.at(-1)).toEqual({
      version: "0.8.4-alpha.649",
      step: "cannot",
      reason: "package-manager",
    });
  });

  it("waits again when the install answers Update later", async () => {
    const a = app({ nobody: true });
    a.install.mockResolvedValueOnce({ ok: false, problem: "Saving work", later: true });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: true });
    expect(a.told.map((report) => report.step)).toEqual(["getting", "restarting", "waiting"]);
  });
});

// The captain's "why would it not go through by itself? ... we need to do a durable fix so all
// users and future updates will go smoothly": the MacBook's one try failed while the Mac mini and
// its own work were starting again on a new version, and the card went up at once.
describe("a try that did not go through", () => {
  it("tries again by itself after 30 seconds, 2 minutes and 10 minutes, and tells the home it failed only after the last", async () => {
    const a = app();
    a.follows.connected();
    await a.settle();
    for (let tried = 1; tried <= 3; tried++) {
      await a.ready({ ok: false, failed: "The update could not be installed." });
      expect(a.told.at(-1)).toEqual({ version: "0.8.4-alpha.649", step: "getting", percent: 0 });
      await a.pass();
      expect(a.follow).toHaveBeenCalledTimes(tried + 1);
    }
    await a.ready({ ok: false, failed: "The update could not be installed." });
    expect(a.waits.map((wait) => wait.ms)).toEqual([30_000, 120_000, 600_000]);
    expect(a.told.filter((report) => report.step === "failed")).toEqual([
      { version: "0.8.4-alpha.649", step: "failed", problem: "The update could not be installed." },
    ]);
    expect(a.told.at(-1)?.step).toBe("failed");
  });

  it("starts again on the version once a later try goes through, with no failure told", async () => {
    const a = app({ nobody: true });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, failed: "The update could not be installed." });
    await a.pass();
    await a.ready({ ok: true });
    expect(a.install.mock.calls.map((call) => call[0])).toEqual(["0.8.4-alpha.649"]);
    expect(a.told.map((report) => report.step)).toEqual(["getting", "restarting"]);
  });

  it("tries an install that did not go through again, getting the version anew first", async () => {
    const a = app({ nobody: true });
    a.install.mockResolvedValueOnce({ ok: false, problem: "The update could not be installed." });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: true });
    expect(a.told.at(-1)).toEqual({ version: "0.8.4-alpha.649", step: "getting", percent: 0 });
    await a.pass();
    expect(a.follow).toHaveBeenCalledTimes(2);
    await a.ready({ ok: true });
    expect(a.install).toHaveBeenCalledTimes(2);
    expect(a.told.map((report) => report.step)).not.toContain("failed");
  });

  // A MacBook's row stayed on Restarting with no end, and no later connection tried again.
  it("tells the home at once of an install only opening the app again gets past, and tries again at the next connection", async () => {
    const a = app({ nobody: true });
    const problem = "Quit Infinitary on the computer that was updating and open it again.";
    a.install.mockResolvedValueOnce({ ok: false, problem, reopen: true });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: true });
    expect(a.told.map((report) => report.step)).toEqual(["getting", "restarting", "failed"]);
    expect(a.told.at(-1)).toEqual({ version: "0.8.4-alpha.649", step: "failed", problem });
    expect(a.waits).toEqual([]);
    a.follows.connected();
    await a.settle();
    expect(a.follow).toHaveBeenCalledTimes(2);
  });

  it("starts the waiting try at once on Update app, and keeps counting the tries", async () => {
    const a = app();
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, failed: "The update could not be installed." });
    a.follows.askedNow();
    await a.settle();
    expect(a.waits[0]?.stopped).toBe(true);
    expect(a.follow).toHaveBeenCalledTimes(2);
    await a.ready({ ok: false, failed: "The update could not be installed." });
    expect(a.waits.map((wait) => wait.ms)).toEqual([30_000, 120_000]);
  });

  it("ends the wait with the connection, and a new connection gets every try again", async () => {
    const a = app();
    a.follows.connected();
    await a.settle();
    for (let tried = 1; tried <= 3; tried++) {
      await a.ready({ ok: false, failed: "The update could not be installed." });
      await a.pass();
    }
    await a.ready({ ok: false, failed: "The update could not be installed." });
    expect(a.told.at(-1)?.step).toBe("failed");
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, failed: "The update could not be installed." });
    expect(a.told.at(-1)?.step).toBe("getting");
    expect(a.waits.at(-1)?.ms).toBe(30_000);
    a.follows.lost();
    expect(a.waits.at(-1)?.stopped).toBe(true);
    expect(a.follow).toHaveBeenCalledTimes(5);
  });
});

// INF-12178's review, finding F3: the captain chose "Check again once the work keeps its copy,
// then follow when idle" for a Windows window that could not follow at its first update.
describe("a Windows window whose work keeps its first copy after the window could not follow", () => {
  it("catches up again once the copy is kept, then starts again once nobody uses it", async () => {
    const a = app({ copyLater: true });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, reason: "installation" });
    expect(a.told.at(-1)).toEqual({
      version: "0.8.4-alpha.649",
      step: "cannot",
      reason: "installation",
    });
    expect(a.whenFollowable).toHaveBeenCalledTimes(1);
    expect(a.follow).toHaveBeenCalledTimes(1);
    await a.keepCopy();
    expect(a.follow).toHaveBeenCalledTimes(2);
    await a.ready({ ok: true });
    // Someone still has a window in front: it waits, as at a connection, with no press.
    expect(a.install).not.toHaveBeenCalled();
    expect(a.told.at(-1)).toEqual({ version: "0.8.4-alpha.649", step: "waiting" });
    a.leave();
    a.follows.noticed();
    await a.settle();
    expect(a.install).toHaveBeenCalledTimes(1);
    expect(a.install.mock.calls[0]?.[0]).toBe("0.8.4-alpha.649");
  });

  it("stops looking when the connection goes, and a copy kept after that starts nothing", async () => {
    const a = app({ copyLater: true });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, reason: "installation" });
    const ready = a.whenFollowable.mock.calls[0]?.[0];
    a.follows.lost();
    expect(a.stopLook).toHaveBeenCalledTimes(1);
    // A look that answered as it was stopped belongs to the connection that went.
    ready?.();
    await a.settle();
    expect(a.follow).toHaveBeenCalledTimes(1);
  });

  it("keeps no look for another reason it cannot follow", async () => {
    const a = app({ copyLater: true });
    a.follows.connected();
    await a.settle();
    await a.ready({ ok: false, reason: "unpublished" });
    expect(a.whenFollowable).not.toHaveBeenCalled();
  });
});

// Locked values: update channel and runbooks (docs/managed-policy.md, "The update channel"):
// a view computer an organization keeps on Stable refuses to follow an alpha home and says why.
describe("an app its organization keeps on Stable", () => {
  it("refuses an alpha home with the policy reason when the home knows it", async () => {
    const a = app({ locked: true, hearsPolicy: true, home: "0.8.4-alpha.649" });
    a.follows.connected();
    await a.settle();
    expect(a.follow).not.toHaveBeenCalled();
    expect(a.unfollow).toHaveBeenCalled();
    expect(a.told).toEqual([{ version: "0.8.4-alpha.649", step: "cannot", reason: "policy" }]);
  });

  it("tells an older home the installation reason with the policy's words", async () => {
    const a = app({ locked: true, hearsPolicy: false, home: "0.8.4-alpha.649" });
    a.follows.connected();
    await a.settle();
    expect(a.follow).not.toHaveBeenCalled();
    expect(a.told).toEqual([
      {
        version: "0.8.4-alpha.649",
        step: "cannot",
        reason: "installation",
        problem: m.devicesAppWhyPolicy(),
      },
    ]);
  });

  it("still follows a stable home", async () => {
    const a = app({ locked: true, hearsPolicy: true, home: "0.8.4" });
    a.follows.connected();
    await a.settle();
    expect(a.follow).toHaveBeenCalledWith("0.8.4");
    expect(a.told).toEqual([{ version: "0.8.4", step: "getting", percent: 0 }]);
  });
});
