import { createECDH, generateKeyPairSync, randomBytes } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type BrowserFrameServer, HomeBrowserDoor } from "./homeBrowserDoor";

// The captain's choice on the browser door's review (2026-12-22): cards, pictures and panels draw
// in a paired browser, whose frames are its own only while it is paired.

function publicKey(): string {
  return generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64url");
}

describe("HomeBrowserDoor frames", () => {
  it("serves frames to a paired browser alone, and forgets them once it is removed", async () => {
    const home = new HomeBrowserDoor({
      dir: join(scratchDir("home-browser-frames-"), "browsers"),
      computer: "harbour",
      tailscaleCommand: Promise.resolve(null),
      allows: () => true,
      emit: () => {},
      onProblem: () => {},
    });
    const forgotten: string[] = [];
    const frames: BrowserFrameServer = {
      keyOf: () => "A".repeat(32),
      mount: async () => ({ refused: "not-served-now" }),
      unmount: () => {},
      forget: (id) => forgotten.push(id),
    };
    try {
      home.attachFrames(frames);
      const { code } = home.pairing.invite();
      const claim = home.pairing.claim({ code, publicKey: publicKey(), name: "Chrome on a Mac" });
      if (!claim.ok) throw new Error(`refused: ${claim.refused}`);
      expect(home.framesFor(claim.browserId)).toBe(frames);
      expect(home.framesFor("browser-00000000-0000-4000-8000-000000000000")).toBeNull();

      home.pairing.remove(claim.browserId);
      expect(forgotten).toEqual([claim.browserId]);
      expect(home.framesFor(claim.browserId)).toBeNull();
    } finally {
      await home.pairing.saved();
      home.close();
    }
  });
});

// From the careful review of browser notifications: a browser hands its address only when its page
// opens, so a computer that takes another name on a new network must still know its own record.
describe("HomeBrowserDoor notifications", () => {
  it("keeps each browser's notifications when the same computer goes by another hostname", async () => {
    const dir = join(scratchDir("home-browser-hostname-"), "browsers");
    const started = (computer: string) =>
      new HomeBrowserDoor({
        dir,
        computer,
        tailscaleCommand: Promise.resolve(null),
        allows: () => true,
        emit: () => {},
        onProblem: () => {},
      });
    const named = vi.spyOn(os, "hostname").mockReturnValue("studio.local");
    syncBuiltinESMExports();
    const first = started("harbour");
    const claim = first.pairing.claim({
      code: first.pairing.invite().code,
      publicKey: publicKey(),
      name: "Chrome on Mac",
    });
    if (!claim.ok) throw new Error(`refused: ${claim.refused}`);
    await first.pushes.publicKey();
    const subscription = {
      endpoint: "https://fcm.googleapis.com/fcm/send/harbour",
      p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
      auth: randomBytes(16).toString("base64url"),
    };
    expect(await first.pushes.set(claim.browserId, subscription)).toEqual({ kept: true });
    await Promise.all([first.pushes.written(), first.pairing.saved()]);
    first.close();

    named.mockReturnValue("dhcp-10-0-0-7");
    syncBuiltinESMExports();
    const again = started("harbour");
    const elsewhere = started("lighthouse");
    try {
      await Promise.all([again.pushes.loaded, elsewhere.pushes.loaded]);
      expect(again.pushes.targets()).toEqual([{ browserId: claim.browserId, subscription }]);
      expect(elsewhere.pushes.targets()).toEqual([]);
    } finally {
      again.close();
      elsewhere.close();
      named.mockRestore();
      syncBuiltinESMExports();
    }
  });
});
