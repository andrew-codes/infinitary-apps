import { describe, expect, it } from "vitest";
import { type CredentialsHost, probeCredentials } from "./linuxCredentials";

// Published systemd credential ids (creds-util.h). The VM check owns actual
// sealing; these protocol replies exercise which service answers are trusted.
const scoped = "ef4ac13679a9480ea7db68897f9f165d";
const unscoped = "93a894094874449090caf2fc93cab553";
const hostOnly = "55b9ed1d38594d43a8319d2ebb332ac6";
const device = "0c7cc07b117645919c4b0bea08bc20fe";

function system(version: number) {
  const calls: string[][] = [];
  const frames: Parameters<CredentialsHost["request"]>[0][] = [];
  const facts = {
    container: false,
    persistent: true,
    access: true,
    missing: "",
    token: scoped,
    explicit: unscoped,
  };
  const host: CredentialsHost = {
    async command(_program, args, input) {
      calls.push(args);
      const reply = (code: number, text: string) => ({ code, output: Buffer.from(text) });
      switch (args[0]) {
        case "--version":
          return reply(0, `systemd ${version} (${version}.1)`);
        case "--container":
          return reply(facts.container ? 0 : 1, "");
        case "has-tpm2":
          return facts.missing
            ? reply(16, `partial\n+driver\n-${facts.missing}\n`)
            : reply(0, "yes\n");
        case "encrypt":
          if (!input) throw new Error("No credential on stdin");
          return reply(0, Buffer.concat([Buffer.from(device, "hex"), input]).toString("base64"));
        case "decrypt":
          if (!input) throw new Error("No blob on stdin");
          return { code: 0, output: Buffer.from(input.toString(), "base64").subarray(16) };
        default:
          throw new Error("Unexpected command");
      }
    },
    persistent: async () => facts.persistent,
    reachable: async () => facts.access,
    async request(frame) {
      frames.push(frame);
      if ("blob" in frame) return Buffer.from(frame.blob, "base64").subarray(16).toString("base64");
      const id = frame.withKey ? facts.explicit : facts.token;
      return Buffer.concat([Buffer.from(id, "hex"), Buffer.from(frame.data, "base64")]).toString(
        "base64",
      );
    },
  };
  return { host, facts, calls, frames };
}

// Approved Linux restart plan: systemd capability and key selection are
// mandatory, not hints. No user data ever goes into the feature probe.
describe("systemd credential selection", () => {
  it("refuses unsupported hosts and distinguishes missing libraries and device access", async () => {
    expect(await probeCredentials(system(249).host)).toBe("unsupported");
    for (const [change, expected] of [
      [{ container: true }, "unsupported"],
      [{ persistent: false }, "unsupported"],
      [{ missing: "firmware" }, "no-tpm"],
      [{ missing: "libraries" }, "libraries"],
      [{ access: false }, "access"],
    ] as const) {
      const { host, facts, calls } = system(255);
      Object.assign(facts, change);
      expect(await probeCredentials(host)).toBe(expected);
      expect(calls.flat()).not.toContain("encrypt");
    }
    const { host, facts } = system(256);
    facts.access = false;
    expect(await probeCredentials(host)).toBe("unsupported");
  });

  it("uses only TPM2 on 250–255 and passes the value through stdin", async () => {
    for (let version = 250; version <= 255; version++) {
      const { host, calls } = system(version);
      const service = await probeCredentials(host);
      if (typeof service === "string") throw new Error(service);
      const token = Buffer.from("staging-token");
      const blob = await service.encrypt("infinitary-secrets-root", token);
      expect(await service.decrypt("infinitary-secrets-root", blob)).toEqual(token);
      expect(calls.at(-2)).toEqual([
        "encrypt",
        "--with-key=tpm2",
        "--tpm2-pcrs=",
        "--name=infinitary-secrets-root",
        "-",
        "-",
      ]);
      expect(calls.flat().includes("has-tpm2")).toBe(version !== 250);
    }
  });

  it("checks host plus TPM and user scope on every write, including after a successful probe", async () => {
    for (let version = 256; version <= 259; version++) {
      const { host, facts, frames } = system(version);
      const service = await probeCredentials(host);
      if (typeof service === "string") throw new Error(service);
      expect(frames.every((f) => f.scope === "user")).toBe(true);
      expect(frames.some((f) => "withKey" in f && f.withKey === "host_tpm2")).toBe(version >= 259);
      for (const id of [hostOnly, unscoped, device]) {
        facts.token = id;
        await expect(
          service.encrypt("infinitary-secrets-root", Buffer.from("staging-token")),
        ).rejects.toThrow();
        await expect(
          service.decrypt("infinitary-secrets-root", Buffer.from(id, "hex").toString("base64")),
        ).rejects.toThrow();
        expect(await probeCredentials(host)).toBe("unsupported");
      }
    }
    const { host, facts, frames } = system(259);
    facts.explicit = scoped;
    const service = await probeCredentials(host);
    if (typeof service === "string") throw new Error(service);
    await service.encrypt("infinitary-secrets-root", Buffer.from("staging-token"));
    expect(frames.at(-1)).toMatchObject({
      scope: "user",
      withKey: "host_tpm2",
      name: "infinitary-secrets-root",
    });
  });
});
