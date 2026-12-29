import { spawn } from "node:child_process";
import { arch, totalmem } from "node:os";
import { type Isolation, type Platform, providerFailed, refused } from "../../lib/protocol.ts";

export type RuntimeName = "docker" | "podman" | "container";

/** What the runtime's computer has, and which limits it can hold a container to. */
export type RuntimeHost = {
  arch: Platform["arch"];
  cpus: number;
  memoryMiB: number;
  limitsCpus: boolean;
  limitsMemory: boolean;
};

export type Mount = { source: string; path: string };

export type NewContainer = {
  name: string;
  image: string;
  arch: Platform["arch"];
  cpus: number;
  memoryMiB: number;
  network: "none" | "open";
  mounts: readonly Mount[];
  /** Settings anyone may read, never a secret: a runtime stores them. */
  env: Record<string, string>;
  labels: Record<string, string>;
  /** Run by /bin/sh as the container's first process, with `args` as $1 on. */
  script: string;
  args: string[];
};

export type Found = {
  /** What names exactly this container, even after its name goes to another. */
  handle: string;
  labels: Record<string, string>;
  running: boolean;
  startedAt?: string;
};

/** The few operations of a container runtime the driver needs. None of them stops or changes the shared runtime. */
export interface Runtime {
  readonly name: RuntimeName;
  readonly isolation: Isolation;
  readonly wholeCpus: boolean;
  host(): Promise<RuntimeHost>;
  create(container: NewContainer): Promise<void>;
  start(handle: string): Promise<void>;
  inspect(name: string): Promise<Found | undefined>;
  list(label: string, value: string): Promise<Found[]>;
  run(handle: string, script: string, args?: readonly string[]): Promise<Output>;
  remove(handle: string): Promise<void>;
}

export type Output = { code: number; stdout: string; stderr: string };

/** The environment the runtime's own program runs in; absent, this process's. */
export type RuntimeEnv = () => NodeJS.ProcessEnv;

function call(command: string, args: readonly string[], env?: RuntimeEnv): Promise<Output> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      ...(env && { env: env() }),
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (text) => (stdout += text));
    child.stderr.setEncoding("utf8").on("data", (text) => (stderr += text));
    child.once("error", (error) => reject(providerFailed(`${command}: ${error.message}`, false)));
    child.once("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

const lastLine = (text: string) => text.trim().split("\n").at(-1) ?? "";

const ABSENT = /no such (?:container|object)|not found/i;
const NO_IMAGE =
  /not found|no such image|manifest|access denied|unauthorized|invalid reference|does not exist|name unknown|unable to find image/i;

abstract class CommandLine {
  abstract readonly name: RuntimeName;
  readonly #env: RuntimeEnv | undefined;

  constructor(env?: RuntimeEnv) {
    this.#env = env;
  }

  protected call(args: readonly string[]): Promise<Output> {
    return call(this.name, args, this.#env);
  }

  protected async must(args: readonly string[]): Promise<string> {
    const { code, stdout, stderr } = await this.call(args);
    if (code !== 0) throw providerFailed(`${this.name} ${args[0]}: ${lastLine(stderr)}`, true);
    return stdout;
  }

  protected async inspected<T>(name: string): Promise<T | undefined> {
    const { code, stdout, stderr } = await this.call(["inspect", name]);
    if (code === 0) return (JSON.parse(stdout) as T[])[0];
    if (ABSENT.test(stderr)) return undefined;
    throw providerFailed(`${this.name} inspect: ${lastLine(stderr)}`, true);
  }

  protected async createWith(flags: readonly string[], container: NewContainer): Promise<void> {
    const args = [
      "create",
      ...["--name", container.name],
      ...["--platform", `linux/${container.arch}`],
      ...["--memory", `${container.memoryMiB}M`],
      ...["--cpus", String(container.cpus)],
      ...(container.network === "none" ? ["--network", "none"] : []),
      ...Object.entries(container.labels).flatMap(([name, value]) => [
        "--label",
        `${name}=${value}`,
      ]),
      ...Object.entries(container.env).flatMap(([name, value]) => ["--env", `${name}=${value}`]),
      ...container.mounts.flatMap(({ source, path }) => [
        "--mount",
        `type=bind,source=${source},target=${path}`,
      ]),
      ...flags,
      ...["--entrypoint", "/bin/sh"],
      container.image,
      ...["-c", container.script, "workenv", ...container.args],
    ];
    const { code, stderr } = await this.call(args);
    if (code === 0) return;
    if (NO_IMAGE.test(stderr)) throw refused("base.image", lastLine(stderr));
    throw providerFailed(`${this.name} create: ${lastLine(stderr)}`, true);
  }

  async start(handle: string): Promise<void> {
    const { code, stderr } = await this.call(["start", handle]);
    if (code === 0) return;
    if (stderr.includes("/bin/sh")) throw refused("base.image", "the image has no /bin/sh");
    throw providerFailed(`${this.name} start: ${lastLine(stderr)}`, true);
  }

  run(handle: string, script: string, args: readonly string[] = []): Promise<Output> {
    return this.call(["exec", handle, "/bin/sh", "-c", script, "workenv", ...args]);
  }
}

type EngineContainer = {
  Id: string;
  Config: { Labels: Record<string, string> | null };
  State: { Running: boolean; StartedAt: string };
};

abstract class Engine extends CommandLine {
  readonly isolation = "container";
  readonly wholeCpus = false;

  create(container: NewContainer): Promise<void> {
    // Without a swap limit equal to it, a memory limit lets as much again go to swap.
    return this.createWith(["--memory-swap", `${container.memoryMiB}M`], container);
  }

  async inspect(name: string): Promise<Found | undefined> {
    const found = await this.inspected<EngineContainer>(name);
    if (!found) return undefined;
    const { Running: running, StartedAt: startedAt } = found.State;
    return {
      handle: found.Id,
      labels: found.Config.Labels ?? {},
      running,
      // Both engines write year 1 for a container that never started.
      ...(startedAt && !startedAt.startsWith("0001") && { startedAt }),
    };
  }

  async list(label: string, value: string): Promise<Found[]> {
    const filter = ["--filter", `label=${label}=${value}`];
    const ids = await this.must(["ps", "--all", "--quiet", "--no-trunc", ...filter]);
    const found = await Promise.all(
      ids
        .split("\n")
        .filter(Boolean)
        .map((id) => this.inspect(id)),
    );
    return found.filter((one) => one !== undefined);
  }

  async remove(handle: string): Promise<void> {
    await this.must(["rm", "--force", "--volumes", handle]);
  }
}

const ARCHES: Record<string, Platform["arch"]> = {
  x86_64: "amd64",
  amd64: "amd64",
  aarch64: "arm64",
  arm64: "arm64",
};

function guestArch(name: string): Platform["arch"] {
  const known = ARCHES[name];
  if (!known) throw providerFailed(`no guests for ${name} processors`, false);
  return known;
}

class Docker extends Engine {
  readonly name = "docker";

  async host(): Promise<RuntimeHost> {
    const info = JSON.parse(await this.must(["info", "--format", "{{json .}}"]));
    // Docker's client answers without its engine, with the reason in this list.
    if (info.ServerErrors?.length) throw providerFailed(`docker: ${info.ServerErrors[0]}`, true);
    if (info.OSType !== "linux")
      throw providerFailed("docker runs no linux containers here", false);
    return {
      arch: guestArch(info.Architecture),
      cpus: info.NCPU,
      memoryMiB: Math.floor(info.MemTotal / 2 ** 20),
      limitsCpus: info.CpuCfsQuota,
      limitsMemory: info.MemoryLimit,
    };
  }
}

class Podman extends Engine {
  readonly name = "podman";

  async host(): Promise<RuntimeHost> {
    const { host } = JSON.parse(await this.must(["info", "--format", "json"]));
    // A rootless podman can lack a controller, and then ignores or refuses its limit.
    const controllers: string[] = host.cgroupControllers ?? [];
    return {
      arch: guestArch(host.arch),
      cpus: host.cpus,
      memoryMiB: Math.floor(host.memTotal / 2 ** 20),
      limitsCpus: controllers.includes("cpu"),
      limitsMemory: controllers.includes("memory"),
    };
  }
}

type AppleContainer = {
  configuration: { id: string; labels: Record<string, string> };
  status: { state: string; startedDate?: string };
};

class AppleContainers extends CommandLine {
  readonly name = "container";
  readonly isolation = "vm";
  readonly wholeCpus = true;

  async host(): Promise<RuntimeHost> {
    const status = JSON.parse(await this.must(["system", "status", "--format", "json"]));
    if (status.status !== "running")
      throw providerFailed("container's service is not running", true);
    return {
      arch: guestArch(arch() === "x64" ? "amd64" : arch()),
      cpus: status.host.cpus,
      memoryMiB: Math.floor(totalmem() / 2 ** 20),
      limitsCpus: true,
      limitsMemory: true,
    };
  }

  create(container: NewContainer): Promise<void> {
    return this.createWith([], container);
  }

  #found({ configuration, status }: AppleContainer): Found {
    return {
      handle: configuration.id,
      labels: configuration.labels,
      running: status.state === "running",
      ...(status.startedDate && { startedAt: status.startedDate }),
    };
  }

  async inspect(name: string): Promise<Found | undefined> {
    const found = await this.inspected<AppleContainer>(name);
    return found && this.#found(found);
  }

  async list(label: string, value: string): Promise<Found[]> {
    const all: AppleContainer[] = JSON.parse(
      await this.must(["list", "--all", "--format", "json"]),
    );
    return all
      .filter(({ configuration }) => configuration.labels[label] === value)
      .map((one) => this.#found(one));
  }

  async remove(handle: string): Promise<void> {
    await this.must(["delete", "--force", handle]);
  }
}

export const RUNTIMES: Record<RuntimeName, (env?: RuntimeEnv) => Runtime> = {
  docker: (env) => new Docker(env),
  podman: (env) => new Podman(env),
  container: (env) => new AppleContainers(env),
};
