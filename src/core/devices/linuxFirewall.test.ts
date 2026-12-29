import { BROWSER_DOOR_PORT } from "@shared/browsers";
import { CONNECTION_PORT } from "@shared/connection";
import { browserFirewallWords, type DeviceFirewall, firewallWords } from "@shared/devices";
import { describe, expect, it } from "vitest";
import { nixosMachine } from "../../../tests/fixtures/nixos-firewall/machines";
import { type FirewallLook, firewallKeepsOut } from "./firewall";

/**
 * A Linux home's firewall at the browser door's port, beside the
 * connection's (docs/devices.md, "A home's firewall"): a home whose firewall
 * let in the connection's port alone left a paired browser's link to time
 * out with nothing said, a gap found while the browser door was built.
 * The captain's answer to this change's code review, which found the notice
 * standing under ufw while browsers got in: under a firewall Tailscale's own
 * rules come ahead of, name the door's port only once those are turned off.
 * nixosFirewall.test.ts owns what NixOS's own rules let in.
 */

/** Ubuntu 24.04's own file once its person ran `sudo ufw enable`. */
const UFW_CONF = `# /etc/ufw/ufw.conf
#

# Set to yes to start on boot. If setting this remotely, be sure to add a rule
# to allow your remote connection before starting ufw. Eg: 'ufw allow 22/tcp'
ENABLED=yes

# Please use the 'ufw' command to set the loglevel. Eg: 'ufw logging medium'.
# See 'man ufw-framework' for details.
LOGLEVEL=low
`;

type LinuxComputer = Omit<FirewallLook, "port">;

const ubuntuWithUfw: LinuxComputer = {
  readFile: (path) => (path === "/etc/ufw/ufw.conf" ? UFW_CONF : null),
  which: () => undefined,
  exists: () => false,
};

/**
 * firewalld answering as `firewall-cmd` does: `yes` and 0 for an open port, `no` and 1 for a closed one.
 * With `prompts` it follows the server policy, as firewalld 2.1.1 did in a login session on Ubuntu 24.04:
 * each query raised a password prompt, listed there, and once dismissed it named no port.
 * `pkcheck` tells the two policies apart without a prompt.
 */
function firewalld(zone: string, open: readonly number[], prompts?: string[]): LinuxComputer {
  return {
    readFile: () => null,
    which: (name) => `/usr/bin/${name}`,
    exists: () => false,
    run: async (program, args) => {
      const asked = args.join(" ");
      if (program === "/usr/bin/systemctl")
        return { ok: asked === "is-active --quiet firewalld.service", output: "" };
      if (program === "/usr/bin/pkcheck") {
        const reads = `--action-id org.fedoraproject.FirewallD1.config.info --process ${process.pid}`;
        return { ok: asked === reads && !prompts, output: "" };
      }
      if (asked === "--get-default-zone") return { ok: true, output: zone };
      if (prompts) {
        prompts.push(asked);
        return { ok: false, output: "" };
      }
      const port = Number(/^--query-port=(\d+)\/tcp$/.exec(asked)?.[1]);
      return open.includes(port) ? { ok: true, output: "yes" } : { ok: false, output: "no" };
    },
  };
}

/** A NixOS computer whose rules let in the ports its scenario names. */
function nixos(name: string): LinuxComputer {
  const box = nixosMachine(name);
  return {
    readFile: (path) => box.files.get(path) ?? null,
    which: () => "/run/current-system/sw/bin/systemctl",
    exists: (path) => path === "/etc/NIXOS",
    run: async (_program, args) => {
      if (args.at(-1) !== box.unit) return { ok: false, output: "" };
      return { ok: true, output: args[0] === "cat" ? box.text : "" };
    },
  };
}

/**
 * What the home finds at each port, and the one line that Settings gives for it,
 * with Tailscale's own rules on, as Tailscale sets them, or turned off.
 */
async function said(computer: LinuxComputer, tailscaleRules: "on" | "off" = "on") {
  const connection = await firewallKeepsOut({ ...computer, port: CONNECTION_PORT });
  const browsers = await firewallKeepsOut({
    ...computer,
    port: BROWSER_DOOR_PORT,
    tailscaleRulesOff: async () => tailscaleRules === "off",
  });
  return { connection, browsers, way: wayOf(connection, browsers) };
}

function wayOf(connection: DeviceFirewall | null, browsers: DeviceFirewall | null) {
  if (connection) return firewallWords(connection, browsers ?? undefined).way;
  return browsers && browserFirewallWords(browsers).way;
}

describe("a Linux home's firewall at the browser door's port", () => {
  it("names the door's port alone where firewalld lets in the connection's", async () => {
    expect(await said(firewalld("public", [47623]))).toEqual({
      connection: null,
      browsers: { name: "firewalld", port: 47624 },
      way: "sudo firewall-cmd --permanent --add-port=47624/tcp && sudo firewall-cmd --reload",
    });
  });

  it("opens both ports with one command where firewalld lets in neither", async () => {
    expect(await said(firewalld("public", []))).toEqual({
      connection: { name: "firewalld", port: 47623 },
      browsers: { name: "firewalld", port: 47624 },
      way: "sudo firewall-cmd --permanent --add-port=47623/tcp --add-port=47624/tcp && sudo firewall-cmd --reload",
    });
  });

  it("says nothing where firewalld lets in both, or its zone opens every port they could be", async () => {
    const nothing = { connection: null, browsers: null, way: null };
    expect(await said(firewalld("public", [47623, 47624]))).toEqual(nothing);
    expect(await said(firewalld("FedoraWorkstation", []))).toEqual(nothing);
  });

  // docs/devices.md, "A home's firewall": the look never asks for a password.
  it("raises no password prompt where firewalld asks for one before it names its ports", async () => {
    const prompts: string[] = [];
    expect(await said(firewalld("public", [47623, 47624], prompts))).toEqual({
      connection: { name: "firewalld", port: 47623 },
      browsers: { name: "firewalld", port: 47624 },
      way: "sudo firewall-cmd --permanent --add-port=47623/tcp --add-port=47624/tcp && sudo firewall-cmd --reload",
    });
    expect(prompts).toEqual([]);
  });

  it("names the door's port under ufw only once Tailscale's own rules are turned off", async () => {
    expect(await said(ubuntuWithUfw, "on")).toEqual({
      connection: { name: "ufw", port: 47623 },
      browsers: null,
      way: "sudo ufw allow 47623/tcp",
    });
    expect(await said(ubuntuWithUfw, "off")).toEqual({
      connection: { name: "ufw", port: 47623 },
      browsers: { name: "ufw", port: 47624 },
      way: "sudo ufw allow 47623,47624/tcp",
    });
  });

  it("names the door's port in NixOS's configuration where its rules let in the connection's alone", async () => {
    expect(await said(nixos("nft-open"))).toEqual({
      connection: null,
      browsers: { name: "nixos", port: 47624 },
      way: "networking.firewall.allowedTCPPorts = [ 47624 ];",
    });
    expect((await said(nixos("nft-closed"))).way).toBe(
      "networking.firewall.allowedTCPPorts = [ 47623 47624 ];",
    );
  });

  // nixpkgs' start script appends its chain to INPUT, where Tailscale puts its own first, as before ufw's.
  it("names the door's port under NixOS's iptables rules only once Tailscale's own are turned off", async () => {
    expect((await said(nixos("ipt-closed"), "on")).way).toBe(
      "networking.firewall.allowedTCPPorts = [ 47623 ];",
    );
    expect((await said(nixos("ipt-closed"), "off")).way).toBe(
      "networking.firewall.allowedTCPPorts = [ 47623 47624 ];",
    );
  });
});
