import { generateKeyPairSync } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BROWSER_LINK_MS, BrowserPairing } from "./browserPairing";

/**
 * The browsers a first mate keeps, from the approved plan for opening it in a
 * browser: a one-use link runs out, a paired browser is kept by its public key
 * across restarts, and Remove refuses it at once.
 */

function publicKey(): string {
  return generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64url");
}

describe("browser pairing", () => {
  it("lets a link pair one browser, then reads its code as used", () => {
    const pairing = new BrowserPairing({ dir: scratchDir("browser-pairing-") });
    const { code } = pairing.invite();
    const first = pairing.claim({ code, publicKey: publicKey(), name: "Chrome on a Mac" });
    expect(first.ok).toBe(true);
    expect(pairing.claim({ code, publicKey: publicKey(), name: "Firefox on Linux" })).toEqual({
      ok: false,
      refused: "used",
    });
    expect(pairing.list().map((browser) => browser.name)).toEqual(["Chrome on a Mac"]);
    expect(pairing.linkOpen()).toBe(false);
    pairing.close();
  });

  it("refuses a link that ran out or was stopped", () => {
    let now = 1_797_900_000_000;
    const pairing = new BrowserPairing({ dir: scratchDir("browser-pairing-"), now: () => now });
    const late = pairing.invite();
    now += BROWSER_LINK_MS;
    expect(pairing.claim({ code: late.code, publicKey: publicKey(), name: "Edge" })).toEqual({
      ok: false,
      refused: "expired",
    });
    const stopped = pairing.invite();
    pairing.stop(stopped.handle);
    expect(pairing.claim({ code: stopped.code, publicKey: publicKey(), name: "Edge" })).toEqual({
      ok: false,
      refused: "unknown",
    });
    expect(pairing.list()).toEqual([]);
    pairing.close();
  });

  it("refuses a key that is not P-256", () => {
    const pairing = new BrowserPairing({ dir: scratchDir("browser-pairing-") });
    const { code } = pairing.invite();
    const rsa = generateKeyPairSync("rsa", { modulusLength: 1024 })
      .publicKey.export({ format: "der", type: "spki" })
      .toString("base64url");
    expect(pairing.claim({ code, publicKey: rsa, name: "Chrome" })).toEqual({
      ok: false,
      refused: "malformed",
    });
    pairing.close();
  });

  it("keeps a paired browser across a restart, in a file only its owner reads", async () => {
    const dir = scratchDir("browser-pairing-");
    const key = publicKey();
    const pairing = new BrowserPairing({ dir });
    const claim = pairing.claim({ code: pairing.invite().code, publicKey: key, name: "Safari" });
    if (!claim.ok) throw new Error(claim.refused);
    await pairing.saved();
    pairing.close();

    const again = new BrowserPairing({ dir });
    await again.loaded;
    expect(again.keyOf(claim.browserId)).toBe(key);
    if (process.platform !== "win32")
      expect(statSync(join(dir, "browsers.json")).mode & 0o077).toBe(0);
    again.close();
  });

  it("takes a removed browser's key off before any listener hears, and keeps it off", async () => {
    const dir = scratchDir("browser-pairing-");
    const pairing = new BrowserPairing({ dir });
    const claim = pairing.claim({
      code: pairing.invite().code,
      publicKey: publicKey(),
      name: "Chrome on a Mac",
    });
    if (!claim.ok) throw new Error(claim.refused);
    // The pairing reaches the file first, so the removal must write the emptied list over it.
    await pairing.saved();
    const heard: (string | undefined)[] = [];
    pairing.subscribe(() => {
      throw new Error("a listener that fails");
    });
    pairing.subscribe(() => heard.push(pairing.keyOf(claim.browserId)));
    expect(pairing.remove(claim.browserId)).toBe(true);
    expect(heard).toEqual([undefined]);
    await pairing.saved();
    pairing.close();
    const again = new BrowserPairing({ dir });
    await again.loaded;
    expect(again.holds(claim.browserId)).toBe(false);
  });
});
