import { join } from "node:path";
import { claimLink, dialHome } from "@core/devices/dial";
import { PRIMARY } from "@core/devices/firstMates";
import { HomeLink } from "@core/devices/homeLink";
import { JoinedHome } from "@core/devices/joinedHome";
import { folderHolder, lockFolder } from "@core/helper/lock";
import type { AbilityChoice } from "@shared/deviceAbilities";
import type { ThisMac } from "@shared/devices";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { otherMac, stopEachTest } from "../../tests/helpers/shellStandIns";
import { viewShell as shell } from "../../tests/helpers/viewShell";

/**
 * A computer added to run work only (docs/view.md, "A computer that cannot
 * control"; outside request #3018: such a computer said it took work while
 * nothing ran on it, and its window could stay blank). Its first mate's
 * computer, the real connection and pairing, refuses its window from the
 * first dial on, so nothing here ever hears a welcome.
 */

stopEachTest();

const WORK_ONLY: AbilityChoice = { control: false, work: true };
const SAM = { name: "sam", uid: 501 };

/** This computer's work folder, and a background whose run takes it as a real one does. */
function workHere() {
  const dataDir = join(scratchDir("infinitary-shell-work-only-"), "work");
  const background = vi.fn(async () => {
    if (folderHolder(dataDir) === null) lockFolder(dataDir);
    return "running" as const;
  });
  return { dataDir, background };
}

/** The folder of a window that joined earlier, with the grant that join kept. */
async function joinedEarlier(link: string) {
  const grant = await claimLink(link, { kind: "mac", name: "MacBook Air", user: SAM });
  const joinedDir = join(scratchDir("infinitary-shell-"), "joined");
  new JoinedHome(joinedDir).join(grant, Date.UTC(2026, 9, 3, 14, 6));
  return { grant, joinedDir };
}

describe("a computer that joined to run work only", () => {
  it("sets its work up though its window is refused, and says it takes work only once its home let that work in", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const work = workHere();
    const air = shell(undefined, work);
    await air.shell.start();
    expect(await air.shell.join(await pro.link("mac", WORK_ONLY))).toEqual({ ok: true });
    await air.until(() => air.shell.thisMac().role === "view" && air.view().controlOff === true);
    await expect.poll(() => work.background.mock.calls.length).toBe(1);
    const kept = new JoinedHome(work.dataDir);
    expect(kept.read()?.grant).toEqual({ ...air.joined.read()?.grant, also: undefined });

    // Its run holds the folder, and has not heard its home yet.
    await air.until(() => folderHolder(work.dataDir) !== null);
    expect(air.view()).toMatchObject({ contact: "lost", workSetup: { state: "starting" } });
    expect(air.view().takesWork).toBeUndefined();

    // What the run writes at its first welcome, which its home gives only to a computer it lets work.
    kept.ownAbilities({ control: false, work: true });
    // Nothing tells the window: it hears its own work by looking again, and tells the page.
    const told = () =>
      air.pushes.filter(({ channel }) => channel === "inf:devices:this-mac").at(-1)?.payload as
        | Extract<ThisMac, { role: "view" }>
        | undefined;
    await air.until(() => told()?.takesWork === true);
    expect(told()?.workSetup).toBeUndefined();
  });

  it("says why its work could not start, and sets it up on Try again", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const work = workHere();
    // The system refuses the background once, as macOS does while Login Items keeps it out.
    work.background.mockImplementationOnce(async () => "failed" as never);
    const air = shell(undefined, work);
    await air.shell.start();
    expect(await air.shell.join(await pro.link("mac", WORK_ONLY))).toEqual({ ok: true });
    await air.until(
      () => air.shell.thisMac().role === "view" && air.view().workSetup?.state === "blocked",
    );
    expect(air.view()).toMatchObject({
      controlOff: true,
      workSetup: { state: "blocked", reason: "background-off" },
    });

    await air.shell.checkWork();
    expect(work.background).toHaveBeenCalledTimes(2);
    expect(air.view().workSetup).toEqual({ state: "starting" });
  });

  it("sets its work up at its next launch, with no new link, when an earlier version never did", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const { grant, joinedDir } = await joinedEarlier(await pro.link("mac", WORK_ONLY));
    const work = workHere();
    const air = shell(joinedDir, work);
    await air.shell.start();
    await air.until(() => air.view().controlOff === true);
    await expect.poll(() => work.background.mock.calls.length).toBe(1);
    expect(new JoinedHome(work.dataDir).read()?.grant).toEqual(grant);
  });

  it("sets its work up when its window comes to a first mate that refused it in the background", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const studio = await otherMac();
    const { joinedDir } = await joinedEarlier(await pro.link("mac"));
    const work = workHere();
    // The first check finds the system refusing, so nothing runs here yet.
    work.background.mockImplementationOnce(async () => "failed" as never);
    const air = shell(joinedDir, work);
    await air.shell.start();
    await air.until(() => air.view().workSetup?.state === "blocked");
    await expect(air.shell.join(await studio.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.shell.firstMatesView().shown !== PRIMARY);
    const reach = () => air.shell.firstMatesView().rows.find((row) => row.id === PRIMARY)?.reach;
    const deviceId = pro.pairing.list()[0]?.id as string;
    expect(pro.pairing.setAbility(deviceId, "control", false)).toEqual({ ok: true });
    await air.until(() => reach() === "cannot-control");
    expect(work.background).toHaveBeenCalledTimes(1);

    // The shown one is left, so the window comes to the one that refused it before.
    await expect(air.shell.leave()).resolves.toBe(true);
    await air.until(() => air.shell.firstMatesView().shown === PRIMARY);
    await expect.poll(() => work.background.mock.calls.length).toBe(2);
  });

  // Forgetting a first mate waits for a switch under way, so its grant is still kept as the window comes to it.
  it("sets nothing up for a first mate that removed it as the window was coming to it", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const studio = await otherMac();
    const { joinedDir } = await joinedEarlier(await pro.link("mac"));
    const work = workHere();
    // Refused each time, so nothing runs here and every check asks the system again.
    work.background.mockImplementation(async () => "failed" as never);
    let picked: Promise<boolean> | null = null;
    const air = shell(joinedDir, work, {
      view: {
        link: (options) =>
          new HomeLink({
            ...options,
            onState: (state) => {
              if (state.removed) picked = air.shell.show(PRIMARY);
              options.onState?.(state);
            },
          }),
      },
    });
    await air.shell.start();
    await air.until(() => air.view().workSetup?.state === "blocked");
    await expect(air.shell.join(await studio.link("mac"))).resolves.toEqual({ ok: true });
    await air.until(() => air.shell.firstMatesView().shown !== PRIMARY);
    expect(work.background).toHaveBeenCalledTimes(1);

    pro.pairing.remove(pro.pairing.list()[0]?.id as string, { farewell: true });
    await air.until(() => picked !== null);
    expect(await picked).toBe(true);
    await air.until(() => !air.shell.firstMatesView().rows.some((row) => row.id === PRIMARY));
    expect(work.background).toHaveBeenCalledTimes(1);
  });

  // The blank window of #3018: a restarted window asks its look before a home far away has refused it.
  it("answers what its window asked before the refusal came, so the window draws", async () => {
    const pro = await otherMac({}, { joinsFromAnotherMac: true });
    const { joinedDir } = await joinedEarlier(await pro.link("mac", WORK_ONLY));
    let arrive = () => {};
    const far = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const air = shell(joinedDir, undefined, {
      view: {
        link: (options) =>
          new HomeLink({
            ...options,
            dial: async (grant) => {
              await far;
              return dialHome(grant);
            },
            // The wait after a refusal, longer than this test: only the refusal itself can answer.
            retryMs: [60_000],
          }),
      },
    });
    await air.shell.start();
    let look: unknown;
    void air.shell.dispatch("inf:shell:preferences", []).then((answer) => {
      look = answer;
    });
    expect(air.view().contact).toBe("reaching");
    arrive();
    await air.until(() => air.view().controlOff === true);
    await expect.poll(() => look).toMatchObject({ appearance: { size: 100 } });
  });
});
