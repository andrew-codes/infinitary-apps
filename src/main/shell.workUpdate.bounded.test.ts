import { execFile } from "node:child_process";
import { chmodSync, existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { claimLink, dialHome } from "@core/devices/dial";
import { FirstMates, PRIMARY } from "@core/devices/firstMates";
import { HomeLink } from "@core/devices/homeLink";
import { JoinedHome } from "@core/devices/joinedHome";
import { startInBackground } from "@core/helper/background";
import { workForUpdate } from "@core/helper/workForUpdate";
import { autoUpdater } from "electron";
import { expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { otherMac, stopEachTest } from "../../tests/helpers/shellStandIns";
import { viewShell as shell } from "../../tests/helpers/viewShell";
import { type RunEnds, STOP_WAIT_MS, workLaunchd } from "../../tests/helpers/workLaunchd";
import { createMacUpdateDriver } from "./host/macUpdates";

/**
 * Two rules of a joined Mac whose work runs from the installed app, over
 * every way its app's update can go (docs/view.md, "Its work while its app
 * updates"; outside request #1557):
 *
 * 1. The app never quits for an update while that work's run still holds
 *    its folder or launchd still holds its agent.
 * 2. Work stopped for an update always runs again, however the update went
 *    and whether or not its home is in reach.
 *
 * Bound: every case of `cases()` on the real update driver, shell, link and
 * folder lock, with launchd and Squirrel stood in.
 */

const quit = vi.hoisted(() => ({ run: () => {} }));
vi.mock("./host/macInstallation", () => ({ readMacInstallation: () => ({ kind: "direct" }) }));
vi.mock("node:os", async (original) => ({
  ...(await original<typeof import("node:os")>()),
  release: () => "24.6.0",
}));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  const native = new EventEmitter();
  return {
    app: { isPackaged: true, isInApplicationsFolder: () => true, getPath: () => "/nowhere" },
    autoUpdater: Object.assign(native, {
      checkForUpdates: () => native.emit("update-downloaded"),
    }),
    session: { fromPartition: () => ({ fetch: () => Promise.reject(new Error("offline")) }) },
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
      httpExecutor = { createRequest: () => {} };
      checkForUpdates = async () => ({
        isUpdateAvailable: true,
        updateInfo: {
          version: "0.9.0",
          files: [
            {
              url: "https://downloads.getinfinitary.com/releases/v0.9.0/Infinitary-0.9.0-universal.zip",
              sha512: "published",
            },
          ],
        },
      });
      downloadUpdate = async () => [];
      quitAndInstall = () => quit.run();
    },
  };
});
vi.mock("node:fs/promises", async (original) => ({
  ...(await original<typeof import("node:fs/promises")>()),
  access: async () => {},
}));

stopEachTest();

const RUN_ENDS: readonly RunEnds[] = ["at-once", "later", "forced"];
/** The person's own Update and restart, and a Mac that follows its home, still unused or used again. */
const ASKED = ["pressed", "following", "used-again"] as const;
const QUITS = ["shutdown-fails", "refused", "refused-later", "quit"] as const;
/**
 * What opens after the quit: a window whose home answers or not, one on
 * another first mate this Mac only controls, or none at all.
 */
const NEXT = ["home-in-reach", "home-away", "another-shown", "nobody"] as const;

type Case = {
  ends: RunEnds;
  asked: (typeof ASKED)[number];
  quits: (typeof QUITS)[number];
  next: (typeof NEXT)[number];
  /** An earlier try failed, and its later start comes due as this one quits. */
  earlier: boolean;
};

function cases(): Case[] {
  const kept: Case[] = [];
  for (const earlier of [false, true])
    for (const ends of RUN_ENDS)
      for (const asked of ASKED)
        for (const quits of QUITS)
          for (const next of NEXT) {
            // Past the point an update stops at, the later steps change nothing: kept once.
            const stopsBefore = ends === "forced" || asked === "used-again";
            if (stopsBefore && quits !== "quit") continue;
            if ((stopsBefore || quits !== "quit") && next !== "nobody") continue;
            kept.push({ ends, asked, quits, next, earlier });
          }
  return kept;
}

type Home = Awaited<ReturnType<typeof otherMac>>;

/** Runs one case on a Mac of its own, and says where a rule broke. */
async function broken(home: Home, another: Home, each: Case): Promise<string[]> {
  const wrong: string[] = [];
  const mac = workLaunchd();
  const grant = await claimLink(await home.link("mac"), {
    kind: "mac",
    name: "Studio",
    user: { name: "sam", uid: 501 },
  });
  const joinedDir = join(scratchDir("infinitary-shell-"), "joined");
  new JoinedHome(joinedDir).join(grant, Date.UTC(2026, 9, 3, 14, 6));
  new JoinedHome(mac.dataDir).join(grant, Date.UTC(2026, 9, 3, 14, 6));
  // Shown last, so every window opens on it, the one that updates too.
  if (each.next === "another-shown")
    new FirstMates(joinedDir).add(
      await claimLink(await another.link("view"), {
        kind: "view",
        name: "Studio",
        user: { name: "sam", uid: 501 },
      }),
      Date.UTC(2026, 9, 4, 9, 30),
    );
  mac.start();
  const armed: (readonly [string, ...string[]])[] = [];
  /** Runs one armed start as the system's shell does, at once, launchctl's place taken by a mark. */
  const comesDue = async (command: readonly [string, ...string[]] | undefined) => {
    if (!command) return;
    const folder = scratchDir("infinitary-later-");
    const program = join(folder, "launchctl");
    writeFileSync(program, `#!/bin/sh\ntouch '${join(folder, "asked")}'\n`);
    chmodSync(program, 0o755);
    const [sh, flag, script, , , ...rest] = command;
    await promisify(execFile)(sh, [flag, script, program, "0", ...rest] as string[]).catch(
      () => undefined,
    );
    if (existsSync(join(folder, "asked")))
      await launchctl(["bootstrap", "gui/502", mac.service.file]);
    rmSync(folder, { recursive: true, force: true });
  };
  if (!("launchctl" in mac.context)) throw new Error("The stand-in is launchd's.");
  const { launchctl } = mac.context;
  const work = {
    dataDir: mac.dataDir,
    background: () =>
      startInBackground(mac.context, {
        launcher: { executable: "/x", args: [] },
        env: {},
        app: null,
      }),
    forUpdate: workForUpdate(mac.context, {
      later: (command) => armed.push(command),
      alive: mac.alive,
      waitMs: STOP_WAIT_MS,
    }),
  };
  const open = async (away: boolean) => {
    const opened = shell(joinedDir, work, {
      view: {
        link: (options) =>
          new HomeLink({
            ...options,
            retryMs: [20],
            dial: (to) => (away ? Promise.reject(new Error("connect ETIMEDOUT")) : dialHome(to)),
          }),
      },
    });
    await opened.shell.start();
    const showsAnother = opened.shell.firstMatesView().shown !== PRIMARY;
    if (showsAnother !== (each.next === "another-shown")) wrong.push("opened on the wrong one");
    return opened;
  };

  const first = await open(true);
  const driver = createMacUpdateDriver({
    prepare: (stillWanted) => first.shell.quitForUpdate(stillWanted),
    notReplaced: () => first.shell.updateNotReplaced(),
  });
  const offer = await driver.check("stable");
  if (!offer) throw new Error("The fixture offers a version.");
  await driver.download(offer, () => {}, new AbortController().signal);

  let hasQuit = false;
  const install = async (how: Case["quits"], asked: Case["asked"]) => {
    if (how === "shutdown-fails")
      vi.spyOn(first.shell, "dispose").mockRejectedValueOnce(new Error("busy"));
    quit.run = () => {
      if (mac.running()) wrong.push("quit while the work runs");
      if (how === "refused") throw new Error("The relaunch was refused.");
      if (how === "quit") hasQuit = true;
    };
    // Used again once the work stopped: the driver asks twice before that.
    let reads = 0;
    const stillWanted =
      asked === "pressed" ? undefined : () => asked === "following" || ++reads <= 2;
    await driver.install(offer.version, stillWanted).catch(() => undefined);
    if (how === "refused-later") autoUpdater.emit("error", new Error("The relaunch failed."));
  };
  const runs = (what: string) =>
    first.until(() => mac.running() && !mac.noted()).catch(() => wrong.push(what));

  if (each.earlier) {
    await install("refused", "pressed");
    await runs("not started after an earlier refusal");
  }
  mac.endsRun(each.ends);
  await install(each.quits, each.asked);
  if (!hasQuit) await runs("not started after an update that did not quit");
  else {
    if (each.earlier) await comesDue(armed[0]);
    if (mac.running()) wrong.push("started while the app is replaced");
    if (each.next === "nobody") await comesDue(armed.at(-1));
    else await open(each.next !== "home-in-reach");
    await runs("not started after the quit");
  }
  autoUpdater.removeAllListeners();
  return wrong.map((what) => `${JSON.stringify(each)}: ${what}`);
}

it("quits for an update only once the work running from this app is gone, and always starts that work again", async () => {
  const home = await otherMac({}, { joinsFromAnotherMac: true });
  const another = await otherMac();
  const all = cases();
  // Each with and without an earlier try: a forced end for three asks, a use again for two ends,
  // and two ends for two asks with three refusals and four ways on after the quit.
  expect(all).toHaveLength(2 * (3 + 2 + 2 * 2 * (3 + 4)));
  const wrong: string[] = [];
  // One at a time: Squirrel's events reach every driver listening.
  for (const each of all)
    wrong.push(
      ...(await broken(home, another, each).catch((e) => [`${JSON.stringify(each)}: ${e}`])),
    );
  expect(wrong).toEqual([]);
}, 60_000);
