import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DriverHost } from "./driverHost";

/**
 * The host against a driver that is a process of its own: the standard's two
 * faces (worker-environments/README.md, "The driver") as they are really
 * spoken. The driver is a small script that keeps nothing between runs, and
 * runs each command on this computer.
 */

const DRIVER = `
const { spawnSync } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const [face, ...rest] = process.argv.slice(2);
if (face === "exec") {
  const split = rest.indexOf("--");
  const id = rest[split - 1];
  const file = rest[rest.indexOf("--failure-file") + 1];
  if (id === "damaged") {
    writeFileSync(file, '{"kind":');
    process.exit(125);
  }
  if (id === "gone") {
    writeFileSync(file, JSON.stringify({ kind: "provider", message: "it has stopped", retry: false }));
    process.exit(125);
  }
  const [command, ...args] = rest.slice(split + 1);
  process.exit(spawnSync(command, args, { stdio: "inherit" }).status);
}
const facts = {
  protocolVersion: "0.1", driver: { name: "script", version: "1" },
  platforms: [{ os: "linux", arch: "arm64" }], isolation: "vm", provider: null,
  capabilities: { base: ["image"], exec: { liveInput: true }, workspace: ["inside"],
    egress: ["none"], lease: "none", paid: false, setup: false, disk: false, methods: [] },
};
const environment = (id) => ({
  id, owner: "mine", state: "ready", specDigest: "0".repeat(64),
  platform: { os: "linux", arch: "arm64" }, isolation: "vm", size: { cpus: 1, memoryMiB: 1 },
  egress: "none", workspace: { mode: "inside", path: "/workspace" }, labels: { owner: "mine" },
});
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  const say = (result) => console.log(JSON.stringify({ jsonrpc: "2.0", id, result }));
  if (method === "initialize") return say(facts);
  if (method === "environment/list") return process.exit(9);
  if (params.id === "nonsense") return say({ id: "nonsense" });
  if (params.id === "garbled") return console.log("not a message");
  say(environment(params.id));
});
`;

let folder: string;
let host: DriverHost;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "driver-host-"));
  const file = join(folder, "driver.cjs");
  await writeFile(file, DRIVER);
  host = new DriverHost({ driver: { command: process.execPath, args: [file] }, owner: "mine" });
});

afterEach(async () => {
  await host.close();
  await rm(folder, { recursive: true, force: true });
});

describe("the driver host with a driver of its own process", () => {
  it("gives a command its variable, and gives back its output, errors and exit code", async () => {
    const script =
      "process.stdout.write(process.env.TOKEN); process.stderr.write('oops'); process.exit(7)";
    const { child, ended } = await host.exec("a", [process.execPath, "-e", script], {
      TOKEN: "a value",
    });
    expect(child.spawnargs.join(" ")).not.toContain("a value");
    const [out, errors, end] = await Promise.all([
      text(child.stdout as NodeJS.ReadableStream),
      text(child.stderr as NodeJS.ReadableStream),
      ended,
    ]);
    expect([out, errors, end]).toEqual(["a value", "oops", { code: 7, signal: null }]);
  });

  // INF-18983: a protected run's yes is read again in the same turn its command starts in.
  it("reads variables given as a function as the command starts, and starts nothing when it throws", async () => {
    const ran = join(folder, "ran");
    const touch = [
      process.execPath,
      "-e",
      `require("fs").writeFileSync(${JSON.stringify(ran)}, process.env.TOKEN)`,
    ];
    const withdrawn = () => {
      throw new Error("withdrawn");
    };
    await expect(host.exec("a", touch, withdrawn)).rejects.toThrow("withdrawn");
    expect(existsSync(ran)).toBe(false);
    await (await host.exec("a", touch, () => ({ TOKEN: "a value" }))).ended;
    expect(readFileSync(ran, "utf8")).toBe("a value");
  });

  it("tells a command that lost its environment from one that failed", async () => {
    const { ended } = await host.exec("gone", ["true"]);
    expect(await ended).toEqual({
      code: 125,
      signal: null,
      failure: { kind: "provider", message: "it has stopped", retry: false },
    });
  });

  it("still ends a command whose driver wrote a damaged failure file", async () => {
    const { ended } = await host.exec("damaged", ["true"]);
    expect(await ended).toMatchObject({ code: 125, failure: { kind: "provider", retry: false } });
  });

  it("starts a driver that ended again for the next call", async () => {
    await expect(host.list()).rejects.toMatchObject({ failure: { kind: "provider", retry: true } });
    expect(await host.get("a")).toMatchObject({ id: "a" });
  });

  it("calls an answer that breaks the contract the provider's failure", async () => {
    await expect(host.get("nonsense")).rejects.toMatchObject({ failure: { kind: "provider" } });
    await expect(host.get("garbled")).rejects.toMatchObject({ failure: { kind: "provider" } });
    expect(await host.get("a")).toMatchObject({ id: "a" });
  });

  it("says a driver that is not there is the provider's failure", async () => {
    const absent = new DriverHost({
      driver: { command: join(folder, "absent"), args: [] },
      owner: "mine",
    });
    await expect(absent.facts()).rejects.toMatchObject({ failure: { kind: "provider" } });
  });
});
