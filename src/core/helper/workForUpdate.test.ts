import { rmSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { STOP_WAIT_MS, workLaunchd } from "../../../tests/helpers/workLaunchd";
import { writeInstalled } from "./background";
import { workForUpdate } from "./workForUpdate";

/**
 * A Mac's work around its app's own update (docs/view.md, "Its work while
 * its app updates"; outside request #1557): macOS's installer replaces no
 * app a process still runs from, so the work is gone before the app quits,
 * and starts again however the update went.
 */

const updateOf = (mac: ReturnType<typeof workLaunchd>, later = vi.fn()) => ({
  later,
  update: workForUpdate(mac.context, { later, alive: mac.alive, waitMs: STOP_WAIT_MS }),
});

describe("a Mac's work around its app's update", () => {
  it("answers only once the run ended and launchd let its agent go, with its later start armed first", async () => {
    const mac = workLaunchd();
    mac.joinedAndRunning();
    mac.endsRun("later");
    const { update, later } = updateOf(mac);
    later.mockImplementation(() => {
      expect(mac.noted()).toBe(true);
      expect(mac.running()).toBe(true);
    });
    expect(await update.stop()).toBe(true);
    expect(mac.running()).toBe(false);
    expect(later).toHaveBeenCalledOnce();
    expect(await update.stopped()).toBe(true);
    await update.startAgain();
    expect(mac.running()).toBe(true);
    expect(await update.stopped()).toBe(false);
  });

  it("starts the work again and refuses the quit when the run does not end in time", async () => {
    const mac = workLaunchd();
    mac.joinedAndRunning();
    mac.endsRun("forced");
    await expect(updateOf(mac).update.stop()).rejects.toThrow("did not end");
    expect(mac.running()).toBe(true);
    expect(mac.starts()).toBe(2);
  });

  it("leaves work alone that runs from a copy of its own, and work that does not run", async () => {
    const kept = workLaunchd({ app: "/Users/sam/work/app/Infinitary.app" });
    kept.joinedAndRunning();
    expect(await updateOf(kept).update.stop()).toBe(false);
    expect(kept.running()).toBe(true);
    const idle = workLaunchd();
    expect(await updateOf(idle).update.stop()).toBe(false);
    expect([...kept.asked, ...idle.asked]).not.toContain("bootout");
  });

  it("goes ahead once its home moved the work to a copy of its own while the update stopped it", async () => {
    const mac = workLaunchd();
    mac.joinedAndRunning();
    const { update, later } = updateOf(mac);
    // The run ends as updated, and launchd reads its agent anew from the copy just kept.
    const first = mac.pid();
    later.mockImplementation(() => {
      writeInstalled(mac.dataDir, {
        service: mac.service,
        app: "/Users/sam/work/app/Infinitary.app",
      });
      mac.startsAgainAs(first + 1);
    });
    expect(await update.stop()).toBe(true);
    expect(mac.running()).toBe(true);
  });

  it("starts nothing again for a computer its home removed meanwhile", async () => {
    const mac = workLaunchd();
    mac.joinedAndRunning();
    const { update } = updateOf(mac);
    await update.stop();
    rmSync(join(mac.dataDir, "home.json"));
    expect(await update.stopped()).toBe(false);
    await update.startAgain();
    expect(mac.running()).toBe(false);
  });
});
