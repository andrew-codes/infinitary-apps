import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ContainerDriver } from "../../worker-environments/drivers/container/driver.ts";
import type { Runtime, RuntimeHost } from "../../worker-environments/drivers/container/runtimes.ts";
import { EnvironmentError, type EnvironmentSpec } from "../../worker-environments/lib/protocol.ts";
import { HOST, MemoryComputer } from "./memoryRuntime";

/**
 * The standard's rule 4 (worker-environments/README.md, "The driver"): a
 * field a driver cannot honor is refused by its name, and never weakened.
 *
 * A bounded check on the real driver: every combination of the values below,
 * on four kinds of runtime. Whether each value can be honored is typed here,
 * beside the value, from the standard's text.
 */

const folder = mkdtempSync(join(tmpdir(), "workenv-refuse-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

type Kind = {
  name: string;
  isolation: Runtime["isolation"];
  wholeCpus: boolean;
  host?: Partial<RuntimeHost>;
};
const KINDS: Kind[] = [
  { name: "containers", isolation: "container", wholeCpus: false },
  { name: "virtual machines", isolation: "vm", wholeCpus: true },
  {
    name: "no processor limit",
    isolation: "container",
    wholeCpus: false,
    host: { limitsCpus: false },
  },
  {
    name: "no memory limit",
    isolation: "container",
    wholeCpus: false,
    host: { limitsMemory: false },
  },
];

/** One value of one field: the field a refusal must name, or nothing when it is honored. */
type Value = {
  spec: Partial<EnvironmentSpec>;
  refused?: string | ((kind: Kind) => string | undefined);
};

const FIELDS: Value[][] = [
  [
    { spec: { base: { image: "tools:1" } } },
    { spec: { base: { vmImage: "debian" } }, refused: "base.vmImage" },
    { spec: { base: { template: "small" } }, refused: "base.template" },
    { spec: { base: { devcontainer: ".devcontainer.json" } }, refused: "base.devcontainer" },
  ],
  [
    { spec: {} },
    { spec: { platform: { os: "linux", arch: "arm64" } } },
    { spec: { platform: { arch: "amd64" } }, refused: "platform.arch" },
    { spec: { platform: { os: "windows" } }, refused: "platform.os" },
  ],
  [
    { spec: {} },
    { spec: { isolation: "none" } },
    { spec: { isolation: "container" } },
    {
      spec: { isolation: "vm" },
      refused: ({ isolation }) => (isolation === "vm" ? undefined : "isolation"),
    },
  ],
  [
    { spec: {} },
    { spec: { network: { egress: "none" } } },
    { spec: { network: { egress: "open" } } },
    { spec: { network: { egress: { allow: ["example.com"] } } }, refused: "network.egress" },
  ],
  [
    { spec: {} },
    { spec: { resources: { cpus: 1.5, memoryMiB: 512 } } },
    { spec: { resources: { cpus: HOST.cpus, memoryMiB: HOST.memoryMiB } } },
    { spec: { resources: { cpus: HOST.cpus + 1 } }, refused: "resources.cpus" },
    { spec: { resources: { memoryMiB: HOST.memoryMiB + 1 } }, refused: "resources.memoryMiB" },
    { spec: { resources: { diskMiB: 1_024 } }, refused: "resources.diskMiB" },
  ],
  [
    { spec: {} },
    { spec: { workspace: { mode: "inside", path: "/work" } } },
    { spec: { workspace: { mode: "shared", path: "/work", source: folder } } },
    { spec: { workspace: { mode: "shared", path: "/work" } }, refused: "workspace.source" },
    {
      spec: { workspace: { mode: "shared", path: "/work", source: join(folder, "absent") } },
      refused: "workspace.source",
    },
  ],
  [
    { spec: {} },
    { spec: { folders: [{ path: "/more", source: folder }] } },
    {
      spec: { folders: [{ path: "/more", source: join(folder, "absent") }] },
      refused: "folders.0.source",
    },
  ],
  [{ spec: {} }, { spec: { lease: { seconds: 600 } } }],
];

function* everyChoice(fields: readonly Value[][]): Generator<Value[]> {
  const [first, ...rest] = fields;
  if (!first) {
    yield [];
    return;
  }
  for (const others of everyChoice(rest)) for (const value of first) yield [value, ...others];
}

describe("the container driver's create, for every combination of fields", () => {
  it.each(KINDS)("honors each field or refuses it by name: $name", async (kind) => {
    let cases = 0;
    for (const choice of everyChoice(FIELDS)) {
      cases++;
      const spec = Object.assign({ labels: { owner: "mine" } }, ...choice.map((one) => one.spec));
      const refusals = choice.flatMap(({ refused }) => {
        const field = typeof refused === "function" ? refused(kind) : refused;
        return field === undefined ? [] : [field];
      });
      if (kind.host?.limitsCpus === false) refusals.push("resources.cpus");
      if (kind.host?.limitsMemory === false) refusals.push("resources.memoryMiB");
      const computer = new MemoryComputer();
      const driver = new ContainerDriver(
        computer.runtime("one", undefined, kind),
        computer.ledger(),
      );
      const said = JSON.stringify(spec);

      if (refusals.length > 0) {
        const error = await driver.create("a", spec).catch((thrown: unknown) => thrown);
        if (!(error instanceof EnvironmentError)) throw new Error(`${said} was not refused`);
        if (error.failure.kind !== "spec" || !refusals.includes(error.failure.field ?? "")) {
          throw new Error(`${said} was refused as ${error.failure.field}`);
        }
        if (computer.containers.size > 0) throw new Error(`${said} left a container`);
        continue;
      }

      const environment = await driver.create("a", spec);
      const [container] = computer.containers.values();
      const asked = spec as EnvironmentSpec;
      const { cpus = 0, memoryMiB = 0 } = asked.resources ?? {};
      const open = asked.network?.egress === "open";
      const holds = {
        network: container?.network === (open ? "open" : "none"),
        "told network": environment.egress === (open ? "open" : "none"),
        cpus: container !== undefined && container.cpus >= cpus && container.cpus <= HOST.cpus,
        "told cpus": environment.size.cpus === container?.cpus,
        memory: container !== undefined && container.memoryMiB >= memoryMiB,
        "told memory": environment.size.memoryMiB === container?.memoryMiB,
        isolation: environment.isolation === kind.isolation,
        mounts:
          JSON.stringify(container?.mounts.map(({ source }) => source)) ===
          JSON.stringify([
            ...(asked.workspace?.source ? [folder] : []),
            ...(asked.folders ? [folder] : []),
          ]),
        "told folders": environment.folders?.[0] === asked.folders?.[0]?.path,
        path: environment.workspace.path === (asked.workspace?.path ?? "/workspace"),
        lease: container?.args[0] === String(asked.lease?.seconds ?? 0),
        "told lease": (environment.leaseEndsAt !== undefined) === (asked.lease !== undefined),
      };
      for (const [what, held] of Object.entries(holds)) {
        if (!held) throw new Error(`${said} was weakened: ${what}`);
      }
    }
    expect(cases).toBe(4 * 4 * 4 * 4 * 6 * 5 * 3 * 2);
  });
});
