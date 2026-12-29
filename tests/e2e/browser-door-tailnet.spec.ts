import { createHash, X509Certificate } from "node:crypto";
import { type Browser, chromium, expect, test } from "@playwright/test";
import * as m from "@shared/i18n/messages.generated";
import { CardStore } from "../../src/core/storage/cardStore";
import { openDatabase } from "../../src/core/storage/db";
import { chromiumTempEnv } from "../helpers/browserChromiumTemp";
import { claimedPort } from "../helpers/claimedPort";
import { collectorTlsFixture } from "../helpers/collectorTlsFixture";
import { scratchDir } from "../helpers/scratchDirs";
import { writeTailscaleStandIn } from "../helpers/tailscaleStandIn";
import { openDevices } from "./deviceFixtures";
import { launchApp } from "./launch";
import { readSavedData } from "./savedData";
import { shownCard, shownEntry } from "./stack";
import { pressKey } from "./windowKeys";

/**
 * The browser door at the built-in Tailscale device (docs/browser-door.md),
 * from the approved plan for opening the first mate in a browser: with the
 * device on and no Tailscale app here, Control from a web browser first says the device's
 * name goes into public certificate logs, then gives a link at
 * `https://infinitary-<computer>.<network>.ts.net` with no port; a browser on
 * another Tailscale device opens it, pairs and answers a card, and its row
 * names that device. Settings is driven by keys (docs/keyboard.md).
 */

const NAME = "infinitary-studio.tail1234.ts.net";
const CARD = "Pick the berth for Monday";

test("a browser on another Tailscale device pairs at the built-in device's own address and answers a card", async () => {
  const userDataDir = scratchDir("infinitary-browser-door-tailnet-");
  const db = openDatabase(userDataDir);
  new CardStore(db).upsert({
    id: "monday-berth",
    title: CARD,
    author: "firstmate",
    meta: "firstmate",
    priority: 50,
    body: "<p>Berth 4 is free all day; berth 7 frees up at noon.</p>",
    status: "ready",
    createdAt: Date.now(),
    actions: [
      { id: "four", label: "Take berth 4", default: true },
      { id: "seven", label: "Wait for berth 7" },
    ],
  });
  db.close();
  const helper = scratchDir("infinitary-tailnet-helper-");
  const tls = collectorTlsFixture(helper, NAME);
  const devicePort = await claimedPort();
  const launched = await launchApp({
    userDataDir,
    withMockProvider: true,
    env: {
      INFINITARY_BROWSER_DOOR_PORT: String(await claimedPort()),
      INFINITARY_TAILSCALE_BIN: writeTailscaleStandIn(helper, {
        dnsName: NAME,
        certDomains: [NAME],
        certificate: { cert: tls.serverCert, key: tls.serverKey },
        // The device's port 443 on the Tailscale network, heard here.
        listenMap: { "443": `127.0.0.1:${devicePort}` },
        caller: {
          nodeName: "alex-ipad",
          dnsName: "alex-ipad.tail1234.ts.net",
          loginName: "alex@example.com",
          tailscaleIP: "100.64.0.99",
        },
      }),
    },
  });
  let browser: Browser | undefined;
  try {
    const { page } = launched;
    await openDevices(page);
    const way = page.locator('[data-device-way="tailscale"]');
    await pressKey(way.getByRole("switch", { name: "Built-in Tailscale" }), "Space");
    await expect(way).toHaveAttribute("data-on", "yes");

    const add = page.locator('[data-device-add="browser"]');
    await add.scrollIntoViewIfNeeded();
    await pressKey(add, "Enter");
    const panel = page.locator("[data-browser-panel]");
    await expect(panel.locator("[data-browser-public-logs]")).toHaveText(
      m.devicesBrowserTailscalePublic({ name: NAME }),
    );
    const links = panel.locator("[data-browser-link]");
    await expect(links).toHaveCount(1);
    await pressKey(
      panel.getByRole("button", { name: m.devicesBrowserTailscaleGet(), exact: true }),
      "Enter",
    );
    const link = links.filter({ hasText: NAME });
    await expect(link).toHaveText(
      /^https:\/\/infinitary-studio\.tail1234\.ts\.net\/pair#[A-Za-z0-9_-]{43}$/,
    );

    // The other device: a Chromium whose network carries the name to the device's port, as
    // Tailscale does, and which trusts this one certificate as browsers trust Let's Encrypt's.
    const key = new X509Certificate(tls.serverCert).publicKey.export({
      type: "spki",
      format: "der",
    });
    browser = await chromium.launch({
      // On Linux Chromium reads the run's dead `all_proxy`; this one name goes past it.
      env: { ...chromiumTempEnv(), NO_PROXY: NAME, no_proxy: NAME },
      args: [
        `--host-resolver-rules=MAP ${NAME}:443 127.0.0.1:${devicePort}`,
        `--ignore-certificate-errors-spki-list=${createHash("sha256").update(key).digest("base64")}`,
      ],
    });
    const tab = await browser.newPage();
    await tab.goto((await link.textContent()) ?? "");
    await expect(shownCard(tab, CARD)).toBeVisible({ timeout: 30_000 });
    expect(new URL(tab.url()).origin).toBe(`https://${NAME}`);
    const row = page.locator("[data-browser-row]");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(m.devicesBrowserConnectedTailscale({ name: "alex-ipad" }));

    await shownEntry(tab).getByRole("button", { name: "Take berth 4", exact: true }).click();
    await expect
      .poll(() =>
        readSavedData(userDataDir, (saved) =>
          saved.prepare("SELECT chosen_action FROM cards WHERE id = ?").get("monday-berth"),
        ),
      )
      .toEqual({ chosen_action: "four" });
  } finally {
    await browser?.close();
    await launched.close();
  }
});
