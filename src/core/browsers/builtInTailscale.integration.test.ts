import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { collectorTlsFixture } from "../../../tests/helpers/collectorTlsFixture";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { writeTailscaleStandIn } from "../../../tests/helpers/tailscaleStandIn";
import { type BrowserDoor, startBrowserDoor } from "../connection/browserDoor";
import { TailscaleService } from "../tailscale/tailscaleService";
import { builtInCertificate } from "./builtInTailscale";
import { HomeBrowserDoor } from "./homeBrowserDoor";

/**
 * The browser door at the built-in Tailscale device, from the approved plan
 * for opening the first mate in a browser: with the device on, a link carries
 * its own name with no port, once the captain has been told the name goes
 * into public certificate logs, and the door answers there with the device's
 * certificate; with the device off, no link names it. The real service, door
 * and pairing over the helper's stand-in program.
 */

const NAME = "infinitary-studio.tail4f2a9c.ts.net";

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

/** The home's own wiring of the three (`src/main/homeConnection.ts`), with the stand-in program as the device. */
async function opened() {
  const root = scratchDir("built-in-door-");
  mkdirSync(join(root, "renderer"));
  writeFileSync(
    join(root, "renderer", "index.html"),
    '<!doctype html><html><head><script type="module" src="./assets/index-Bx1.js"></script></head><body></body></html>',
  );
  const tls = collectorTlsFixture(root, NAME);
  const devicePort = await claimedPort();
  let enabled = false;
  const device = new TailscaleService({
    userDataDir: join(root, "userdata"),
    binaryPath: writeTailscaleStandIn(join(root, "helper"), {
      dnsName: NAME,
      certDomains: [NAME],
      certificate: { cert: tls.serverCert, key: tls.serverKey },
      listenMap: { "443": `127.0.0.1:${devicePort}` },
    }),
    listenPort: 47_623,
    computerName: () => "Studio",
    readEnabled: () => enabled,
    writeEnabled: (on) => {
      enabled = on;
    },
  });
  closing.push(() => device.close(true));
  const home = new HomeBrowserDoor({
    dir: join(root, "browsers"),
    computer: "harbour",
    tailscaleCommand: Promise.resolve(null),
    allows: () => true,
    emit: () => {},
    port: await claimedPort(),
    onProblem: () => {},
  });
  closing.push(() => home.close());
  home.attachBuiltIn(device);
  const door: BrowserDoor = startBrowserDoor({
    browsers: home.pairing,
    files: () => ({ renderer: join(root, "renderer"), web: join(root, "web") }),
    accept: (_request, socket) => socket.destroy(),
    allows: () => home.allows(),
    tailscale: () => home.doorTailscale(),
    tailnet: () => home.doorTailnet(),
    onServed: () => home.noteServed(),
    facts: () => ({ protocolVersion: "1.0.0", appVersion: "0.8.23" }),
    port: home.port,
    onProblem: () => {},
  });
  closing.push(() => door.close());
  closing.push(home.subscribe(() => void door.reconcile()));
  home.attachDoor(door);
  /** A page asked for at the device's port 443, its certificate checked for the name as a browser does. */
  const page = () =>
    new Promise<number>((done, fail) => {
      const asked = request(
        {
          host: "127.0.0.1",
          port: devicePort,
          servername: NAME,
          ca: tls.ca,
          headers: { host: NAME },
          agent: false,
        },
        (answer) => {
          answer.resume();
          done(answer.statusCode ?? 0);
        },
      );
      asked.on("error", fail);
      asked.end();
    });
  return { home, device, page };
}

describe.skipIf(process.platform === "win32")("the door at the built-in Tailscale device", () => {
  it("links at the device's own name, with no port, once its certificate was asked for", async () => {
    const { home, device, page } = await opened();
    expect(home.tailscale()).toEqual({ state: "none" });
    await device.setEnabled(true);
    // The name would land in public certificate logs, so nothing is fetched before the press.
    await expect.poll(() => home.tailscale()).toEqual({ state: "ask", name: NAME });
    expect((await home.invite()).tailscale).toBeUndefined();

    const view = await home.fetchTailscaleCertificate();
    expect(view.tailscale).toEqual({ state: "ready", name: NAME });
    expect((await home.invite()).tailscale).toMatch(
      /^https:\/\/infinitary-studio\.tail4f2a9c\.ts\.net\/pair#[A-Za-z0-9_-]{43}$/,
    );
    expect(await page()).toBe(200);

    // Off: no link names it, and nothing answers there.
    await device.setEnabled(false);
    await expect.poll(() => home.tailscale()).toEqual({ state: "none" });
    expect((await home.invite()).tailscale).toBeUndefined();
    await expect(page()).rejects.toThrow();

    // On again: the kept certificate serves without asking.
    await device.setEnabled(true);
    await expect.poll(() => home.tailscale()).toEqual({ state: "ready", name: NAME });
    expect(await page()).toBe(200);
  });
});

describe("the built-in device's certificate", () => {
  // Let's Encrypt can take longer over a first certificate than the helper's 30-second answer.
  it("asks again after an attempt that ran out of time, and stops at a refusal", async () => {
    let clock = 0;
    const slow = {
      getCertificate: async (domain = "") => {
        clock += 30_000;
        if (clock === 30_000) throw new Error("context deadline exceeded");
        return { domain, certPem: "the certificate", keyPem: "the key" };
      },
    };
    expect(await builtInCertificate(slow, NAME, () => clock)).toEqual({
      cert: "the certificate",
      key: "the key",
    });

    let asked = 0;
    const refused = {
      getCertificate: async () => {
        asked += 1;
        throw new Error("your Tailscale account does not support getting TLS certs");
      },
    };
    await expect(builtInCertificate(refused, NAME, () => clock)).rejects.toThrow("TLS certs");
    expect(asked).toBe(1);
  });
});
