import { createECDH, generateKeyPairSync, randomBytes } from "node:crypto";
import { cpSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BrowserPairing } from "./browserPairing";
import { BrowserPushRecords } from "./browserPushRecords";
import { shownReceipt } from "./webPush";

/**
 * Where each paired browser's cards are pushed (docs/browser-door.md,
 * "Notifications"), from the approved plan for notifications in a paired
 * browser: the computer's own keys, a subscription only at a known service,
 * dropped with its browser, and the last notification a browser says it showed.
 */

const NOW = 1_797_811_200_000;

function subscription(
  endpoint = `https://fcm.googleapis.com/fcm/send/${randomBytes(9).toString("hex")}`,
) {
  const browser = createECDH("prime256v1");
  return {
    endpoint,
    p256dh: browser.generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}

const open: { records: BrowserPushRecords; pairing: BrowserPairing }[] = [];
afterEach(async () => {
  for (const { records, pairing } of open.splice(0)) {
    await Promise.all([records.written(), pairing.saved()]);
    records.close();
    pairing.close();
  }
});

function started(dir: string, computer = "harbour") {
  const pairing = new BrowserPairing({ dir, now: () => NOW });
  const problems: string[] = [];
  const records = new BrowserPushRecords({
    dir,
    pairing,
    now: () => NOW,
    changed: () => {},
    onProblem: (text) => problems.push(text),
    computer,
  });
  open.push({ records, pairing });
  return { pairing, records, problems };
}

function paired(pairing: BrowserPairing): string {
  const { code } = pairing.invite();
  const publicKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64url");
  const claim = pairing.claim({ code, publicKey, name: "Chrome on a Mac" });
  if (!claim.ok) throw new Error(`refused: ${claim.refused}`);
  return claim.browserId;
}

describe("the push record", () => {
  it("keeps the computer's keys and each browser's subscription across a restart, readable by its owner alone", async () => {
    const dir = join(scratchDir("browser-push-"), "browsers");
    const first = started(dir);
    const browser = paired(first.pairing);
    const key = await first.records.publicKey();
    const given = subscription();
    expect(await first.records.set(browser, given)).toEqual({ kept: true });
    await Promise.all([first.records.written(), first.pairing.saved()]);
    if (process.platform !== "win32")
      expect(statSync(join(dir, "push.json")).mode & 0o777).toBe(0o600);

    const again = started(dir);
    expect(await again.records.publicKey()).toBe(key);
    expect(again.records.targets()).toEqual([{ browserId: browser, subscription: given }]);
    expect(again.problems).toEqual([]);
  });

  it("reads no subscription in a copy of the data folder or on another computer", async () => {
    const root = scratchDir("browser-push-copy-");
    const dir = join(root, "browsers");
    const first = started(dir);
    const browser = paired(first.pairing);
    const key = await first.records.publicKey();
    await first.records.set(browser, subscription());
    await Promise.all([first.records.written(), first.pairing.saved()]);
    cpSync(dir, join(root, "copy"), { recursive: true });

    for (const other of [started(join(root, "copy")), started(dir, "lighthouse")]) {
      await other.records.loaded;
      expect(other.pairing.holds(browser)).toBe(true);
      expect(other.records.targets()).toEqual([]);
    }
    expect(await started(join(root, "copy")).records.publicKey()).not.toBe(key);
  });

  it("drops a removed browser's subscription at once and from the file", async () => {
    const dir = join(scratchDir("browser-push-remove-"), "browsers");
    const { pairing, records } = started(dir);
    const [browser, other] = [paired(pairing), paired(pairing)];
    await records.publicKey();
    const given = subscription();
    await records.set(browser, given);
    await records.set(other, subscription());
    pairing.remove(browser);
    expect(records.targets().map((target) => target.browserId)).toEqual([other]);
    expect(await records.set(browser, given)).toEqual({ kept: false, why: "off" });
    await records.written();
    const saved = JSON.parse(readFileSync(join(dir, "push.json"), "utf8"));
    expect(Object.keys(saved.browsers)).toEqual([other]);
  });

  it("keeps no address outside the known services, and none its service ended", async () => {
    const { pairing, records } = started(join(scratchDir("browser-push-keep-"), "browsers"));
    const browser = paired(pairing);
    await records.publicKey();
    expect(await records.set(browser, subscription())).toEqual({ kept: true });
    expect(await records.set(browser, subscription("https://192.168.1.20/push"))).toEqual({
      kept: false,
      why: "service",
    });
    // The browser dropped the address it had for this one, so its row says off.
    expect(records.notificationsOf(browser)).toEqual({ on: false });
    const ended = subscription();
    await records.set(browser, ended);
    records.forget(browser, ended.endpoint);
    expect(records.targets()).toEqual([]);
    expect(await records.set(browser, ended)).toEqual({ kept: false, why: "gone" });
    expect(await records.set(browser, subscription())).toEqual({ kept: true });
  });

  it("notes a notification shown only by that push's own receipt, within what the clocks allow", async () => {
    const { pairing, records } = started(join(scratchDir("browser-push-shown-"), "browsers"));
    const browserId = paired(pairing);
    await records.publicKey();
    const given = subscription();
    await records.set(browserId, given);
    const sentAt = NOW - 60_000;
    const receipt = shownReceipt(given.auth, sentAt);
    expect(records.notificationsOf(browserId)).toEqual({ on: true });

    const forged = shownReceipt(subscription().auth, sentAt);
    expect(records.noteShown({ browserId, sentAt, receipt: forged, shownAt: NOW })).toBe(false);
    expect(records.noteShown({ browserId, sentAt: sentAt + 1, receipt, shownAt: NOW })).toBe(false);
    expect(records.notificationsOf(browserId)).toEqual({ on: true });

    // A clock ahead of the computer's reads as now; one behind, as when the push went.
    records.noteShown({ browserId, sentAt, receipt, shownAt: 5 });
    expect(records.notificationsOf(browserId)).toEqual({ on: true, shownAt: sentAt });
    records.noteShown({ browserId, sentAt, receipt, shownAt: NOW + 9e9 });
    expect(records.notificationsOf(browserId)).toEqual({ on: true, shownAt: NOW });
    // An older one said late moves nothing back.
    records.noteShown({ browserId, sentAt, receipt, shownAt: sentAt + 1 });
    expect(records.notificationsOf(browserId)).toEqual({ on: true, shownAt: NOW });
  });
});
