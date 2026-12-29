import { writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { BROWSER_DOOR_PORT } from "@shared/browsers";
import type { DeviceAddresses } from "@shared/devices";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture, waitFor } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import {
  disposableCertificate,
  shellStandIn,
  TAILSCALE_NAME,
  tailscaleStatus,
} from "../../tests/helpers/tailscaleAppStandIn";
import { type Core, startCore } from "./index";

vi.mock("./devices/dnsSd", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./devices/dnsSd")>()),
  SYSTEM_DNS_SD: (await import("../../tests/helpers/dnsSdStandIn")).standInDnsSd([]),
}));

/**
 * The gap found while the browser door was built (docs/devices.md, "A home's
 * firewall"): a Linux home whose firewall lets in the connection's port alone
 * said nothing while a paired browser's link timed out. This starts a home on
 * Linux with programs standing in for firewalld and the Tailscale app, and
 * reads what the home tells its windows, so it holds that the door, the look
 * and where devices find the home are joined; linuxFirewall.test.ts and
 * pairingFirewall.test.ts own what each finds and when.
 */

/** firewalld letting in the connection's port alone, answering first on the search path. */
function firewalldOnPath(): void {
  const systemctl = shellStandIn("systemctl", `[ "$*" = "is-active --quiet firewalld.service" ]`);
  const firewallCmd = shellStandIn(
    "firewall-cmd",
    `case "$1" in
  --query-port=47623/tcp) echo yes ;;
  --get-default-zone) echo public ;;
  *) echo no; exit 1 ;;
esac`,
  );
  // Without it, a computer's own polkit answers for its own firewall.
  const pkcheck = shellStandIn("pkcheck", `[ "$2" = org.fedoraproject.FirewallD1.config.info ]`);
  vi.stubEnv(
    "PATH",
    [dirname(systemctl), dirname(firewallCmd), dirname(pkcheck), process.env.PATH].join(delimiter),
  );
}

/** The Tailscale app running, with a certificate for the computer's name for whoever asks. */
function tailscaleAppHere(): void {
  const made = disposableCertificate();
  writeFileSync(join(made, "status.json"), tailscaleStatus());
  vi.stubEnv(
    "INFINITARY_TAILSCALE_APP_BIN",
    shellStandIn(
      "tailscale",
      `[ "$1" = status ] && exec cat '${join(made, "status.json")}'
[ "$1" = cert ] && exec cat '${join(made, "cert.pem")}' '${join(made, "key.pem")}'
exit 1`,
    ),
  );
}

describe.skipIf(process.platform !== "linux")(
  "a Linux home's browser door and its firewall",
  () => {
    let core: Core | undefined;

    afterEach(async () => {
      await core?.dispose();
      core = undefined;
      vi.unstubAllEnvs();
      delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
      // The Claude SDK sets this as it is imported (tests/helpers/pureProject.ts).
      delete process.env.NoDefaultCurrentDirectoryInExePath;
    }, 60_000);

    it("tells its windows the door's port may be closed once a browser's link names the computer", async () => {
      firewalldOnPath();
      tailscaleAppHere();
      vi.stubEnv("PI_OFFLINE", "1");
      quotaFixture("browser-door-firewall-quota-");
      core = await startCore(fakeHost(scratchDir("browser-door-firewall-")).host);
      const { pairedBrowsers } = core.services;
      // The stand-in's Tailscale addresses are not this computer's, so no real door can listen there.
      pairedBrowsers.attachDoor({
        reconcile: async () => {},
        serves: () => true,
        servesName: () => false,
      });
      const pushed: DeviceAddresses[] = [];
      core.events.subscribe((channel, payload) => {
        if (channel === "inf:devices:addresses") pushed.push(payload as DeviceAddresses);
      });

      const before = await core.dispatch("inf:devices:addresses", []);
      expect(before.firewall).toBeUndefined();
      expect(before.browserFirewall).toBeUndefined();

      await core.dispatch("inf:browsers:invite", []);
      await waitFor(() => pairedBrowsers.tailscale().state === "ask", 10_000);
      await core.dispatch("inf:browsers:tailscale-certificate", []);
      expect(pairedBrowsers.tailscale()).toEqual({ state: "ready", name: TAILSCALE_NAME });

      await waitFor(() => pushed.some((addresses) => addresses.browserFirewall), 10_000);
      const after = await core.dispatch("inf:devices:addresses", []);
      expect(after.browserFirewall).toEqual({ name: "firewalld", port: BROWSER_DOOR_PORT });
      expect(after.firewall).toBeUndefined();
    }, 120_000);
  },
);
