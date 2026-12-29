import { join } from "node:path";
import { JoinedHome } from "@core/devices/joinedHome";
import { lockFolder } from "@core/helper/lock";
import type { DeviceGrant } from "@shared/devices";
import { WORK_REACH_GRACE_MS, type WorkSetupReport } from "@shared/workSetup";
import { expect, it, onTestFinished } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { ViewWorkHere } from "./viewWorkHere";

/**
 * What a window its first mate's computer refused says of the work beside it
 * (docs/view.md, "A computer that cannot control"; outside request #3018: it
 * said the computer took work while nothing ran there). Read from a real
 * work folder, with a clock each case moves.
 */

const GRANT: DeviceGrant = {
  at: "192.168.1.20:47800",
  homeKey: "xU4vQm0Jr3n9o2b7c1d5e8f6g0h2i4k6l8m1n3p5q7r",
  deviceId: "5b0e6c1c-6c0c-4c55-9c1e-0a4b7a8f2d11",
  kind: "mac",
  key: "-----BEGIN PRIVATE KEY-----\nMIGHAgEA\n-----END PRIVATE KEY-----\n",
  cert: "-----BEGIN CERTIFICATE-----\nMIIBszCC\n-----END CERTIFICATE-----\n",
};
const RUNNING: WorkSetupReport = { state: "running" };

function workBeside(host = "192.168.1.20", platform = "darwin") {
  const dataDir = join(scratchDir("infinitary-work-here-"), "work");
  const clock = { now: Date.UTC(2026, 9, 3, 14, 6) };
  const folder = new JoinedHome(dataDir, () => {});
  const work = new ViewWorkHere({
    workDir: dataDir,
    deviceId: GRANT.deviceId,
    host: () => host,
    platform,
    changed: () => {},
    now: () => clock.now,
  });
  return {
    work,
    folder,
    later: (ms: number) => {
      clock.now += ms;
    },
    /** A run takes the folder, as the background's does; its answer ends it. */
    run: (grant = GRANT) => {
      folder.join(grant, 1);
      const end = lockFolder(dataDir);
      let ended = false;
      const once = () => {
        if (!ended) end();
        ended = true;
      };
      onTestFinished(once);
      return once;
    },
  };
}

it("says the computer takes work only while a run its home let in holds the folder", () => {
  const { work, folder, run, later } = workBeside();
  expect(work.reading()).toEqual({ workSetup: { state: "starting" } });
  const end = run();
  work.checked(RUNNING);
  expect(work.reading()).toEqual({ workSetup: { state: "starting" } });
  folder.ownAbilities({ control: false, work: true });
  expect(work.reading()).toEqual({ takesWork: true });
  later(WORK_REACH_GRACE_MS * 10);
  expect(work.reading()).toEqual({ takesWork: true });

  // The run stops: it is given the time a start takes, then named.
  end();
  expect(work.reading()).toEqual({ workSetup: { state: "starting" } });
  later(WORK_REACH_GRACE_MS);
  expect(work.reading()).toEqual({ workSetup: { state: "blocked", reason: "not-running" } });
});

it("claims nothing for a computer whose Can take work is off", () => {
  const { work, folder, run } = workBeside();
  run();
  work.checked(RUNNING);
  folder.ownAbilities({ control: false, work: false });
  expect(work.reading()).toEqual({});
});

it("names what its own check found, and claims nothing where nothing sets work up", () => {
  const { work } = workBeside();
  work.checked({ state: "blocked", reason: "background-off" });
  expect(work.reading()).toEqual({ workSetup: { state: "blocked", reason: "background-off" } });
  work.checked(null);
  expect(work.reading()).toEqual({});
});

it.each([
  ["on a Mac dialing its own network", "192.168.1.20", "darwin", "local-network"],
  ["on a Mac dialing beyond its network", "100.101.102.103", "darwin", "not-reached"],
  ["on a Windows PC", "192.168.1.20", "win32", "not-reached"],
] as const)("names a run its home never heard, %s", (_where, host, platform, reason) => {
  const { work, run, later } = workBeside(host, platform);
  run();
  work.checked(RUNNING);
  later(WORK_REACH_GRACE_MS - 1);
  expect(work.reading()).toEqual({ workSetup: { state: "starting" } });
  later(1);
  expect(work.reading()).toEqual({ workSetup: { state: "blocked", reason } });
});

it("never takes another first mate's work in the folder for this one's", () => {
  const { work, folder, run } = workBeside();
  // Its own first mate let it work here once, which the folder still says after another's work took it.
  run()();
  folder.ownAbilities({ control: false, work: true });
  run({ ...GRANT, deviceId: "0e5d1f0a-3a39-4b2b-8a53-7f0d0c1b2a33" });
  work.checked({ state: "blocked", reason: "other-home" });
  expect(work.reading()).toEqual({ workSetup: { state: "blocked", reason: "other-home" } });
});
