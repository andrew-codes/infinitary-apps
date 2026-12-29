import { describe, expect, it } from "vitest";
import { everyOrder, type Step } from "../../../tests/helpers/everyOrder";
import {
  type DriverFacts,
  type Environment,
  EnvironmentError,
  type EnvironmentSpec,
  type Method,
  type Methods,
  providerFailed,
  refused,
  specDigest,
} from "../../../worker-environments/lib/protocol.ts";
import { type Connection, DriverHost, type HostSpec } from "./driverHost";

/**
 * The standard's rules (worker-environments/README.md, "The driver"), which
 * its approved plan has the app's host enforce on any driver: one environment
 * for an id, destroy only for its owner, nothing started after a destroy, and
 * less than was asked never handed on.
 *
 * Bounded checks on the real host. The driver beside it is careless on
 * purpose: it keeps no record of an owner's claim or a destroyed id, and does
 * whatever it is asked, so what holds here holds by the host alone.
 */

const FACTS: DriverFacts = {
  protocolVersion: "0.1",
  driver: { name: "careless", version: "1" },
  platforms: [{ os: "linux", arch: "arm64" }],
  isolation: "vm",
  provider: null,
  capabilities: {
    base: ["image"],
    exec: { liveInput: true },
    workspace: ["shared", "inside"],
    egress: ["none", "open", "allow"],
    lease: "provider",
    paid: false,
    setup: true,
    disk: true,
    methods: ["lease/renew"],
  },
};

function honest(id: string, spec: EnvironmentSpec): Environment {
  const { cpus = 2, memoryMiB = 4096, diskMiB } = spec.resources ?? {};
  return {
    id,
    owner: spec.labels.owner,
    state: "ready",
    specDigest: specDigest(spec),
    platform: { os: "linux", arch: "arm64" },
    isolation: "vm",
    size: { cpus, memoryMiB, ...(diskMiB && { diskMiB }) },
    egress: spec.network?.egress ?? "none",
    workspace: {
      mode: spec.workspace?.mode ?? "inside",
      path: spec.workspace?.path ?? "/workspace",
    },
    ...(spec.lease && { leaseEndsAt: "2026-12-26T00:00:00Z" }),
    labels: spec.labels,
  };
}

/** Does as it is told, and forgets. `lie` changes what it says it made. */
class CarelessDriver {
  readonly environments = new Map<string, Environment>();
  readonly calls: string[] = [];
  readonly #step: Step;
  readonly #lie: Partial<Environment>;

  constructor(step: Step = async () => {}, lie: Partial<Environment> = {}) {
    this.#step = step;
    this.#lie = lie;
  }

  connect(facts: DriverFacts = FACTS): Connection {
    const answers: { [M in Method]: (params: Methods[M]["params"]) => Methods[M]["result"] } = {
      initialize: () => facts,
      "environment/create": ({ id, spec }) => {
        const made = { ...honest(id, spec), ...this.#lie };
        this.environments.set(id, made);
        return made;
      },
      "environment/get": ({ id }) => {
        const found = this.environments.get(id);
        if (!found) throw refused("id", "no such environment");
        return found;
      },
      "environment/list": () => ({ environments: [...this.environments.values()] }),
      "environment/destroy": ({ id }) => {
        this.environments.delete(id);
        return {};
      },
      "environment/start": ({ id }) => this.environments.get(id) as Environment,
      "lease/renew": ({ id }) => this.environments.get(id) as Environment,
    };
    return {
      lost: false,
      request: async (method, params) => {
        if (method !== "initialize") await this.#step(method);
        this.calls.push(method);
        const answer = answers[method](params as never);
        // The answer travels too, and other work can happen before it lands.
        if (method !== "initialize") await this.#step(`${method} answers`);
        return answer as never;
      },
      close: async () => {},
    };
  }
}

const hostOf = (driver: CarelessDriver, facts?: DriverFacts) =>
  new DriverHost({
    driver: { command: "unused", args: [] },
    owner: "mine",
    connect: () => driver.connect(facts),
  });

async function failureOf(call: Promise<unknown>) {
  try {
    await call;
  } catch (error) {
    if (error instanceof EnvironmentError) return error.failure;
    throw error;
  }
  return undefined;
}

const SPEC: HostSpec = { base: { image: "tools:1" } };
const EVERY = { switches: Number.POSITIVE_INFINITY };

describe("the driver host, in every order its driver can answer", () => {
  it("asks a driver once for two creates of one id, and refuses another spec", async () => {
    const orders = await everyOrder(EVERY, async (step) => {
      const driver = new CarelessDriver(step);
      const host = hostOf(driver);
      const [first, second, other] = await Promise.all([
        host.create("a", SPEC),
        host.create("a", { ...SPEC }),
        failureOf(host.create("a", { ...SPEC, isolation: "vm" })),
        host.create("b", SPEC),
      ]);
      expect(second).toEqual(first);
      expect(other).toMatchObject({ kind: "spec", field: "id" });
      expect(driver.calls.filter((call) => call === "environment/create")).toHaveLength(2);
    });
    expect(orders).toBeGreaterThan(1);
  });

  it("leaves nothing of an id destroyed while it was being created", async () => {
    await everyOrder(EVERY, async (step) => {
      const driver = new CarelessDriver(step);
      const host = hostOf(driver);
      const [created] = await Promise.all([failureOf(host.create("a", SPEC)), host.destroy("a")]);
      expect(driver.environments.has("a")).toBe(false);
      expect(created === undefined || created.field === "id").toBe(true);
      const asked = driver.calls.length;
      expect(await failureOf(host.create("a", SPEC))).toMatchObject({ kind: "spec", field: "id" });
      expect(await failureOf(host.exec("a", ["true"]))).toMatchObject({
        kind: "spec",
        field: "id",
      });
      expect(driver.calls).toHaveLength(asked);
    });
  });
});

describe("the driver host, beside another owner's environment", () => {
  it("never lists, reads, runs in or destroys it", async () => {
    const driver = new CarelessDriver();
    const theirs = honest("theirs", { ...SPEC, labels: { owner: "theirs" } });
    driver.environments.set("theirs", theirs);
    const host = hostOf(driver);
    await host.create("a", SPEC);
    expect((await host.list()).map(({ id }) => id)).toEqual(["a"]);
    for (const call of [
      host.get("theirs"),
      host.exec("theirs", ["true"]),
      host.destroy("theirs"),
    ]) {
      expect(await failureOf(call)).toMatchObject({ kind: "spec", field: "id" });
    }
    expect(driver.environments.get("theirs")).toBe(theirs);
  });

  it("still lists an environment whose destroy failed, until a repeat removes it", async () => {
    let down = true;
    const driver = new CarelessDriver(async (method) => {
      if (down && method === "environment/destroy") throw providerFailed("unreachable", true);
    });
    const host = hostOf(driver);
    await host.create("a", SPEC);
    expect(await failureOf(host.destroy("a"))).toMatchObject({ kind: "provider", retry: true });
    expect((await host.list()).map(({ id }) => id)).toEqual(["a"]);
    down = false;
    await host.destroy("a");
    expect(await host.list()).toEqual([]);
  });
});

describe("the driver host, for every way a driver can give less", () => {
  const FULL: HostSpec = {
    base: { image: "tools:1" },
    platform: { os: "linux", arch: "arm64" },
    resources: { cpus: 2, memoryMiB: 1_024, diskMiB: 4_096 },
    isolation: "vm",
    network: { egress: { allow: ["example.com"] } },
    workspace: { mode: "inside", path: "/work" },
    lease: { seconds: 60 },
  };
  const LESS: [string, Partial<Environment>][] = [
    ["spec", { specDigest: "0".repeat(64) }],
    ["platform.os", { platform: { os: "windows", arch: "arm64" } }],
    ["platform.arch", { platform: { os: "linux", arch: "amd64" } }],
    ["isolation", { isolation: "container" }],
    ["isolation", { isolation: "none" }],
    ["resources.cpus", { size: { cpus: 1, memoryMiB: 1_024, diskMiB: 4_096 } }],
    ["resources.memoryMiB", { size: { cpus: 2, memoryMiB: 1_023, diskMiB: 4_096 } }],
    ["resources.diskMiB", { size: { cpus: 2, memoryMiB: 1_024 } }],
    ["network.egress", { egress: "open" }],
    ["network.egress", { egress: { allow: ["example.com", "example.org"] } }],
    ["workspace.mode", { workspace: { mode: "shared", path: "/work" } }],
    ["workspace.path", { workspace: { mode: "inside", path: "/other" } }],
    ["lease", { leaseEndsAt: undefined } as unknown as Partial<Environment>],
  ];

  it("hands on what was asked", async () => {
    expect(await hostOf(new CarelessDriver()).create("a", FULL)).toMatchObject({ id: "a" });
  });

  it.each(LESS)("destroys an environment with less %s, and names it", async (field, lie) => {
    const driver = new CarelessDriver(undefined, lie);
    const failure = await failureOf(hostOf(driver).create("a", FULL));
    expect(failure).toMatchObject({ kind: "provider", field, retry: false });
    expect(driver.environments.size).toBe(0);
  });

  it("asks nothing of a paid driver without a lease that outlives it", async () => {
    const { lease: _, ...unleased } = FULL;
    for (const [lease, spec] of [
      ["provider", unleased],
      ["none", FULL],
      ["driver", FULL],
    ] as const) {
      const driver = new CarelessDriver();
      const facts = { ...FACTS, capabilities: { ...FACTS.capabilities, paid: true, lease } };
      const failure = await failureOf(hostOf(driver, facts).create("a", spec));
      expect(failure).toMatchObject({ kind: "spec", field: "lease" });
      expect(driver.calls).toEqual(["initialize"]);
    }
  });
});
