import { describe, expect, it } from "vitest";
import { CallChipController, EXCLUSIVE_READ_MS } from "./callChip";

// Intent: INF-15581's approved plan, items 5 and 6, which the review of
// INF-15591 held as still asked for a call held in Infinitary's window: the
// chip shows while a call is on, the overlay is switched on, and neither
// Infinitary's window nor the panel is in front; a lock hides it; a removed
// display moves it to the pointer's; on Windows, while a program holds
// exclusive full screen, the chip hides and the microphone mutes, and when
// the game lets go the chip returns and the mute goes back as it was.

function harness(options: { windows?: boolean } = {}) {
  const world = { overlayOn: true, appInFront: false, exclusive: false };
  const did: string[] = [];
  let made = 0;
  let reading: (() => void) | null = null;
  const chip = new CallChipController({
    overlayOn: () => world.overlayOn,
    appInFront: () => world.appInFront,
    ...(options.windows ? { exclusiveFullScreen: () => world.exclusive } : {}),
    open: () => {
      made++;
      return {
        show: () => did.push("show"),
        hide: () => did.push("hide"),
        moveToPointer: () => did.push("move"),
        destroy: () => did.push("destroy"),
      };
    },
    hush: (on) => did.push(on ? "hush" : "unhush"),
    every: (run, ms) => {
      expect(ms).toBe(EXCLUSIVE_READ_MS);
      reading = run;
      return 1;
    },
    stop: () => {
      reading = null;
    },
  });
  return {
    chip,
    world,
    did,
    made: () => made,
    /** One second passes: the call reads exclusive full screen again. */
    tick: () => reading?.(),
    reading: () => reading !== null,
  };
}

describe("the call's chip over other apps", () => {
  it("shows for a call while another app is in front and the overlay is on", () => {
    const h = harness();
    h.chip.calling(true);
    expect(h.chip.onScreen).toBe(true);
    expect(h.did).toEqual(["show"]);
  });

  it("hides while Infinitary's window or the overlay's panel is in front, and shows again after", () => {
    const h = harness();
    h.world.appInFront = true;
    h.chip.calling(true);
    expect(h.chip.onScreen).toBe(false);
    h.world.appInFront = false;
    h.chip.update();
    expect(h.chip.onScreen).toBe(true);
    h.world.appInFront = true;
    h.chip.update();
    expect(h.did).toEqual(["show", "hide"]);
  });

  it("shows nothing while the overlay is switched off", () => {
    const h = harness();
    h.world.overlayOn = false;
    h.chip.calling(true);
    expect(h.chip.onScreen).toBe(false);
    expect(h.made()).toBe(0);
  });

  it("is destroyed when the call ends, and a new call makes a new one", () => {
    const h = harness();
    h.chip.calling(true);
    h.chip.calling(false);
    expect(h.chip.onScreen).toBe(false);
    h.chip.calling(true);
    expect(h.did).toEqual(["show", "destroy", "show"]);
    expect(h.made()).toBe(2);
  });

  it("hides on a lock and comes back on the unlock", () => {
    const h = harness();
    h.chip.calling(true);
    h.chip.lock(true);
    expect(h.chip.onScreen).toBe(false);
    h.chip.lock(false);
    expect(h.chip.onScreen).toBe(true);
  });

  it("moves to the pointer's display when its own goes", () => {
    const h = harness();
    h.chip.calling(true);
    h.chip.displayRemoved();
    expect(h.did).toEqual(["show", "move"]);
  });

  it("reads no full screen on a Mac", () => {
    const h = harness();
    h.chip.calling(true);
    expect(h.reading()).toBe(false);
  });

  it("on Windows hides and hushes the microphone while a program holds exclusive full screen, then gives both back", () => {
    const h = harness({ windows: true });
    h.chip.calling(true);
    expect(h.reading()).toBe(true);
    h.world.exclusive = true;
    h.tick();
    expect(h.chip.onScreen).toBe(false);
    h.tick();
    h.world.exclusive = false;
    h.tick();
    expect(h.chip.onScreen).toBe(true);
    expect(h.did).toEqual(["show", "hush", "hide", "unhush", "show"]);
  });

  it("on Windows hushes at once for a call that starts over a full-screen game, and stops reading at the end", () => {
    const h = harness({ windows: true });
    h.world.exclusive = true;
    h.chip.calling(true);
    expect(h.did).toEqual(["hush"]);
    h.chip.calling(false);
    expect(h.reading()).toBe(false);
    h.world.exclusive = false;
    h.chip.calling(true);
    expect(h.did).toEqual(["hush", "show"]);
  });

  // The approved plan: nothing changes for people who leave the overlay off.
  it("on Windows reads no full screen and never hushes while the overlay is switched off", () => {
    const h = harness({ windows: true });
    h.world.overlayOn = false;
    h.world.exclusive = true;
    h.chip.calling(true);
    expect(h.reading()).toBe(false);
    expect(h.did).toEqual([]);
  });

  it("on Windows gives the microphone back when the overlay is switched off during a hush, and reads again when it comes on", () => {
    const h = harness({ windows: true });
    h.world.exclusive = true;
    h.chip.calling(true);
    h.world.overlayOn = false;
    h.chip.update();
    expect(h.reading()).toBe(false);
    h.world.overlayOn = true;
    h.chip.update();
    expect(h.reading()).toBe(true);
    expect(h.did).toEqual(["hush", "unhush", "hush"]);
  });
});
