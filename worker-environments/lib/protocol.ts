import { createHash } from "node:crypto";
import { mismatch } from "./schema.ts";

export const PROTOCOL_VERSION = "0.1";

export type Isolation = "none" | "container" | "vm";
export type Platform = { os: "linux" | "macos" | "windows"; arch: "amd64" | "arm64" };
export type Egress = "none" | "open" | { allow: string[] };

export type EnvironmentSpec = {
  base: { image?: string; devcontainer?: string; vmImage?: string; template?: string };
  platform?: Partial<Platform>;
  resources?: { cpus?: number; memoryMiB?: number; diskMiB?: number };
  isolation?: Isolation;
  network?: { egress?: Egress };
  workspace?: { mode: "shared" | "inside"; path?: string; source?: string };
  folders?: { path: string; source: string }[];
  setup?: string[];
  lease?: { seconds: number };
  labels: { owner: string; [name: string]: string };
};

export type EnvironmentState = "creating" | "ready" | "paused" | "stopped" | "failed" | "destroyed";

export type Environment = {
  id: string;
  owner: string;
  state: EnvironmentState;
  specDigest: string;
  platform: Platform;
  isolation: Isolation;
  size: { cpus: number; memoryMiB: number; diskMiB?: number };
  egress: Egress;
  workspace: { mode: "shared" | "inside"; path: string };
  folders?: string[];
  leaseEndsAt?: string;
  labels: Record<string, string>;
  failure?: Failure;
};

export type Capabilities = {
  base: ("image" | "devcontainer" | "vmImage" | "template")[];
  exec: { liveInput: boolean };
  workspace: ("shared" | "inside")[];
  folders?: boolean;
  egress: ("none" | "open" | "allow")[];
  lease: "none" | "driver" | "environment" | "provider";
  paid: boolean;
  setup: boolean;
  disk: boolean;
  methods: string[];
};

export type DriverFacts = {
  protocolVersion: string;
  driver: { name: string; version: string };
  /** Whose machines the environments run on, as a person knows them; null for the computer the driver runs on. */
  provider: string | null;
  platforms: Platform[];
  isolation: Isolation;
  capabilities: Capabilities;
};

export type Methods = {
  initialize: { params: { protocolVersion: string }; result: DriverFacts };
  "environment/create": { params: { id: string; spec: EnvironmentSpec }; result: Environment };
  "environment/get": { params: { id: string }; result: Environment };
  "environment/list": { params: { owner: string }; result: { environments: Environment[] } };
  "environment/destroy": { params: { id: string; owner: string }; result: Record<string, never> };
  "environment/start": { params: { id: string; owner: string }; result: Environment };
  "lease/renew": { params: { id: string; owner: string }; result: Environment };
};
export type Method = keyof Methods;

/** Whose a failure is: the provider's, the request's or the task's. */
export type Failure = {
  kind: "provider" | "spec" | "task";
  message: string;
  field?: string;
  retry?: boolean;
};

export class EnvironmentError extends Error {
  readonly failure: Failure;

  constructor(failure: Failure) {
    super(failure.field ? `${failure.field}: ${failure.message}` : failure.message);
    this.name = "EnvironmentError";
    this.failure = failure;
  }
}

export const refused = (field: string, message: string) =>
  new EnvironmentError({ kind: "spec", field, message });
export const providerFailed = (message: string, retry: boolean) =>
  new EnvironmentError({ kind: "provider", message, retry });

export function failureOf(error: unknown): Failure {
  if (error instanceof EnvironmentError) return error.failure;
  return {
    kind: "provider",
    message: error instanceof Error ? error.message : String(error),
    retry: false,
  };
}

/** Throws a spec failure naming the first field of `value` that misses its schema. */
export function requireShape(value: unknown, ref: string, under = ""): void {
  const miss = mismatch(value, ref);
  if (!miss) return;
  // A request's spec is its caller's own words, so its fields are named without the wrapper.
  const field = miss.field.replace(/^spec\./, "");
  throw refused(field || under || "params", miss.message);
}

/** Every default the standard gives an absent field, in one place both sides read. */
export function asked(spec: EnvironmentSpec) {
  return {
    isolation: spec.isolation ?? ("container" as Isolation),
    egress: spec.network?.egress ?? ("none" as Egress),
    workspace: {
      mode: spec.workspace?.mode ?? "inside",
      path: spec.workspace?.path ?? "/workspace",
    },
    folders: (spec.folders ?? []).map(({ path }) => path),
  } as const;
}

export const ISOLATION_ORDER: readonly Isolation[] = ["none", "container", "vm"];
export const meetsIsolation = (given: Isolation, floor: Isolation) =>
  ISOLATION_ORDER.indexOf(given) >= ISOLATION_ORDER.indexOf(floor);
export const egressKind = (egress: Egress) => (typeof egress === "string" ? egress : "allow");

/**
 * Refuses, by name, each field of a spec that a driver's own facts say it
 * cannot honor. A driver runs it before it creates anything, and a host runs
 * it again so that a careless driver never gets the chance.
 */
export function refuseUnsupported(
  spec: EnvironmentSpec,
  facts: Pick<DriverFacts, "platforms" | "isolation" | "capabilities">,
): void {
  const { capabilities } = facts;
  const want = asked(spec);
  for (const base of Object.keys(spec.base) as Capabilities["base"]) {
    if (!capabilities.base.includes(base))
      throw refused(`base.${base}`, "this driver cannot start from it");
  }
  const { os, arch } = spec.platform ?? {};
  if (os && !facts.platforms.some((platform) => platform.os === os)) {
    throw refused("platform.os", `this driver has no ${os} guests`);
  }
  if (
    arch &&
    !facts.platforms.some((platform) => platform.arch === arch && (!os || platform.os === os))
  ) {
    throw refused("platform.arch", `this driver has no ${arch} guests`);
  }
  if (spec.resources?.diskMiB !== undefined && !capabilities.disk) {
    throw refused("resources.diskMiB", "this driver cannot hold an environment to a disk size");
  }
  if (!meetsIsolation(facts.isolation, want.isolation)) {
    throw refused(
      "isolation",
      `this driver gives ${facts.isolation}, which is weaker than ${want.isolation}`,
    );
  }
  if (!capabilities.egress.includes(egressKind(want.egress))) {
    throw refused("network.egress", `this driver cannot enforce ${egressKind(want.egress)}`);
  }
  if (!capabilities.workspace.includes(want.workspace.mode)) {
    throw refused("workspace.mode", `this driver has no ${want.workspace.mode} workspace`);
  }
  if (want.workspace.mode === "shared" && spec.workspace?.source === undefined) {
    throw refused("workspace.source", "a shared workspace names the host folder it shows");
  }
  if (want.workspace.mode === "inside" && spec.workspace?.source !== undefined) {
    throw refused("workspace.source", "only a shared workspace has a host folder");
  }
  if (want.folders.length > 0 && !capabilities.folders) {
    throw refused("folders", "this driver shows no folder beside the workspace");
  }
  const taken = [want.workspace.path];
  for (const [index, path] of want.folders.entries()) {
    if (taken.includes(path)) throw refused(`folders.${index}.path`, "another folder is there");
    taken.push(path);
  }
  if (spec.setup?.length && !capabilities.setup)
    throw refused("setup", "this driver runs no setup commands");
  if (spec.lease && capabilities.lease === "none")
    throw refused("lease", "this driver keeps no lease");
  if (capabilities.paid && !spec.lease) throw refused("lease", "a paid environment needs a lease");
}

/** RFC 8785 for JSON values: names sorted by UTF-16 unit, no spaces, JavaScript's own numbers. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value).filter(([, inner]) => inner !== undefined);
    entries.sort(([a], [b]) => (a < b ? -1 : 1));
    return `{${entries.map(([name, inner]) => `${JSON.stringify(name)}:${canonicalJson(inner)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export const specDigest = (spec: EnvironmentSpec) =>
  createHash("sha256").update(canonicalJson(spec)).digest("hex");

/**
 * The first field in which an environment is not what its spec asked for. A
 * host reads each answer with it, so a driver that weakens is caught by name.
 */
export function unmetField(
  id: string,
  spec: EnvironmentSpec,
  environment: Environment,
): string | undefined {
  const want = asked(spec);
  const { cpus = 0, memoryMiB = 0, diskMiB } = spec.resources ?? {};
  const { size, platform, workspace } = environment;
  const met: [string, boolean][] = [
    ["id", environment.id === id],
    ["labels.owner", environment.owner === spec.labels.owner],
    ["spec", environment.specDigest === specDigest(spec)],
    ["platform.os", platform.os === (spec.platform?.os ?? platform.os)],
    ["platform.arch", platform.arch === (spec.platform?.arch ?? platform.arch)],
    ["isolation", meetsIsolation(environment.isolation, want.isolation)],
    ["resources.cpus", size.cpus >= cpus],
    ["resources.memoryMiB", size.memoryMiB >= memoryMiB],
    ["resources.diskMiB", diskMiB === undefined || (size.diskMiB ?? 0) >= diskMiB],
    ["network.egress", canonicalJson(environment.egress) === canonicalJson(want.egress)],
    ["workspace.mode", workspace.mode === want.workspace.mode],
    ["workspace.path", workspace.path === want.workspace.path],
    ["folders", canonicalJson(environment.folders ?? []) === canonicalJson(want.folders)],
    ["lease", !spec.lease || environment.leaseEndsAt !== undefined],
  ];
  return met.find(([, holds]) => !holds)?.[0];
}
