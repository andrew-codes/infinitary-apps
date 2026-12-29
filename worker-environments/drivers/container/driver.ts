import { randomUUID } from "node:crypto";
import { rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import {
  asked,
  type DriverFacts,
  type Environment,
  EnvironmentError,
  type EnvironmentSpec,
  type Failure,
  PROTOCOL_VERSION,
  providerFailed,
  refused,
  refuseUnsupported,
  specDigest,
} from "../../lib/protocol.ts";
import type { Handlers } from "../../lib/serve.ts";
import { type Ledger, nameOf } from "./ledger.ts";
import type { Found, Mount, NewContainer, Runtime, RuntimeHost } from "./runtimes.ts";

export const DRIVER_VERSION = "0.1.0";

const OWNER = "workenv.owner";
const FACTS = "workenv.facts";
/** The size of an environment whose spec names none, or the runtime's own where it has less. */
export const DEFAULT_CPUS = 2;
export const DEFAULT_MEMORY_MIB = 4096;
const REMOVAL_PAUSE_MS = 100;
const REMOVAL_LOOKS = 100;

/**
 * The container's first process. It holds the container open, keeps the lease
 * inside so that it runs out even when nothing outside is alive, and starts it
 * again on USR1. It sleeps in short spells because a computer that slept does
 * not count that time in `sleep`, and `wait` also reaps orphans.
 */
const KEEPER = `
trap 'exit 0' TERM INT
trap 'end=$(($(date +%s) + $1))' USR1
end=$(($(date +%s) + $1))
while [ "$1" = 0 ] || [ "$(date +%s)" -lt "$end" ]; do
  left=$((end - $(date +%s)))
  { [ "$1" = 0 ] || [ "$left" -gt 30 ]; } && left=30
  sleep "$left" &
  wait $!
done
`;

/**
 * Makes the workspace folder. With no network a runtime leaves the container's
 * own name out of the hosts file, and then each program that looks it up, as
 * git does for a commit, waits seconds for a name server that is not there.
 */
const FIRST_COMMAND = `
mkdir -p -- "$1" || exit 1
grep -qsw -- "$(hostname)" /etc/hosts || echo "127.0.0.1 $(hostname)" >>/etc/hosts
exit 0
`;

/**
 * Gives the person's own user a name and a home inside, which programs such as
 * git and ssh look up, and an inside workspace that root made for them.
 */
const ADD_USER = `
grep -q "^[^:]*:[^:]*:$1:" /etc/passwd || {
  mkdir -p /home/workenv && chown "$1:$2" /home/workenv || exit 1
  echo "workenv:x:$1:$2::/home/workenv:/bin/sh" >>/etc/passwd || exit 1
}
[ -z "$3" ] || chown "$1:$2" "$3"
`;

/** A shared folder, and the spec's field that names it. */
type Share = Mount & { field: string };

function sharesOf(spec: EnvironmentSpec): Share[] {
  const { mode, path } = asked(spec).workspace;
  const source = mode === "shared" ? spec.workspace?.source : undefined;
  return [
    ...(source === undefined ? [] : [{ field: "workspace", source, path }]),
    ...(spec.folders ?? []).map((folder, index) => ({ field: `folders.${index}`, ...folder })),
  ];
}

/** Everything about an environment that is settled at create. It rides one label, so a list needs no other record. */
type Facts = Omit<Environment, "state" | "leaseEndsAt" | "failure"> & { leaseSeconds?: number };

// Apple's runtime takes few characters in a label, and base64url is within them.
const encoded = (text: string) => Buffer.from(text).toString("base64url");

function factsOf(found: Found): Facts | undefined {
  try {
    return JSON.parse(Buffer.from(found.labels[FACTS] ?? "", "base64url").toString());
  } catch {
    return undefined;
  }
}

export class ContainerDriver {
  readonly #runtime: Runtime;
  readonly #ledger: Ledger;
  readonly #pause: () => Promise<void>;
  /** Creates in flight here, so that a repeat waits for the first instead of racing its setup. */
  readonly #creating = new Map<string, Promise<Environment>>();

  constructor(
    runtime: Runtime,
    ledger: Ledger,
    pause: () => Promise<void> = () => setTimeout(REMOVAL_PAUSE_MS),
  ) {
    this.#runtime = runtime;
    this.#ledger = ledger;
    this.#pause = pause;
  }

  handlers(): Handlers {
    return {
      initialize: () => this.initialize(),
      "environment/create": ({ id, spec }) => this.create(id, spec),
      "environment/get": ({ id }) => this.get(id),
      "environment/list": async ({ owner }) => ({ environments: await this.list(owner) }),
      "environment/destroy": async ({ id, owner }) => {
        await this.destroy(id, owner);
        return {};
      },
      "environment/start": ({ id, owner }) => this.start(id, owner),
      "lease/renew": ({ id, owner }) => this.renew(id, owner),
    };
  }

  async initialize(): Promise<DriverFacts> {
    return this.#facts(await this.#runtime.host());
  }

  #facts(host: RuntimeHost): DriverFacts {
    return {
      protocolVersion: PROTOCOL_VERSION,
      driver: { name: this.#runtime.name, version: DRIVER_VERSION },
      provider: null,
      platforms: [{ os: "linux", arch: host.arch }],
      isolation: this.#runtime.isolation,
      capabilities: {
        base: ["image"],
        exec: { liveInput: true },
        workspace: ["shared", "inside"],
        folders: true,
        egress: ["none", "open"],
        lease: "environment",
        paid: false,
        setup: true,
        disk: false,
        methods: ["environment/start", "lease/renew"],
      },
    };
  }

  /** The size the environment gets: what was asked or more, and never more than the runtime can hold it to. */
  #size(spec: EnvironmentSpec, host: RuntimeHost): Environment["size"] {
    if (!host.limitsCpus) throw refused("resources.cpus", "this runtime cannot limit processors");
    if (!host.limitsMemory)
      throw refused("resources.memoryMiB", "this runtime cannot limit memory");
    const { cpus = Math.min(DEFAULT_CPUS, host.cpus) } = spec.resources ?? {};
    const { memoryMiB = Math.min(DEFAULT_MEMORY_MIB, host.memoryMiB) } = spec.resources ?? {};
    if (cpus > host.cpus) throw refused("resources.cpus", `the runtime has ${host.cpus}`);
    if (memoryMiB > host.memoryMiB) {
      throw refused("resources.memoryMiB", `the runtime has ${host.memoryMiB}`);
    }
    return { cpus: this.#runtime.wholeCpus ? Math.ceil(cpus) : cpus, memoryMiB };
  }

  async create(id: string, spec: EnvironmentSpec): Promise<Environment> {
    // A repeat with another spec still goes through, to be refused against the first one's claim.
    const key = `${id} ${specDigest(spec)}`;
    const running = this.#creating.get(key);
    if (running) return running;
    const made = this.#create(id, spec).finally(() => this.#creating.delete(key));
    this.#creating.set(key, made);
    return made;
  }

  async #create(id: string, spec: EnvironmentSpec): Promise<Environment> {
    const host = await this.#runtime.host();
    refuseUnsupported(spec, this.#facts(host));
    const size = this.#size(spec, host);
    const want = asked(spec);
    const shares = sharesOf(spec);
    for (const share of shares) await refuseUnshareable(share);
    const facts: Facts = {
      id,
      owner: spec.labels.owner,
      specDigest: specDigest(spec),
      platform: { os: "linux", arch: host.arch },
      isolation: this.#runtime.isolation,
      size,
      egress: want.egress,
      workspace: want.workspace,
      ...(want.folders.length > 0 && { folders: want.folders }),
      labels: spec.labels,
      ...(spec.lease && { leaseSeconds: spec.lease.seconds }),
    };
    const container: NewContainer = {
      name: nameOf(id),
      image: spec.base.image as string,
      arch: host.arch,
      ...size,
      network: want.egress === "none" ? "none" : "open",
      mounts: shares.map(({ source, path }) => ({ source, path })),
      env: { WORKENV_WORKSPACE: want.workspace.path },
      labels: { [OWNER]: encoded(facts.owner), [FACTS]: encoded(JSON.stringify(facts)) },
      script: KEEPER,
      args: [String(spec.lease?.seconds ?? 0)],
    };

    const claim = { id, owner: facts.owner, digest: facts.specDigest };
    const holder = await this.#ledger.claim(claim);
    if (holder.owner !== facts.owner) throw refused("id", "another owner has this id");
    await this.#refuseDestroyed(id);
    if (holder.digest !== facts.specDigest) throw refused("id", "this id has a different spec");

    try {
      const found = await this.#make(facts, container);
      await this.#startOnce(facts, found);
      await this.#prepare(facts, found, spec, shares);
    } catch (error) {
      // A destroy in between is why a container was not there, whatever the runtime said about it.
      await this.#refuseDestroyed(id);
      throw error;
    }
    return this.get(id);
  }

  async #refuseDestroyed(id: string): Promise<void> {
    if ((await this.#ledger.marked(id, "destroyed")) !== undefined) {
      throw refused("id", "this environment was destroyed, and its id is not used again");
    }
  }

  async #make(facts: Facts, container: NewContainer): Promise<Found> {
    const { id } = facts;
    // Read before looking: another create can make the container in between.
    const made = (await this.#ledger.marked(id, "made")) !== undefined;
    let found = await this.#runtime.inspect(container.name);
    if (!found) {
      if (made) {
        throw providerFailed("the container was removed outside this driver", false);
      }
      const failed = await this.#runtime.create(container).then(
        () => undefined,
        (error: unknown) => error,
      );
      // Two creates can race for the name. The loser finds the winner's container.
      found = await this.#runtime.inspect(container.name);
      if (!found) throw failed ?? providerFailed("the container is gone", true);
    }
    const theirs = factsOf(found);
    if (theirs?.id !== id || theirs.owner !== facts.owner) {
      throw refused("id", "a container with this environment's name belongs to someone else");
    }
    if (theirs.specDigest !== facts.specDigest) throw refused("id", "this id has a different spec");
    await this.#ledger.mark(id, "made");
    return found;
  }

  /**
   * Destroy marks first and looks for a container second, and this looks for
   * the mark after the container exists: whichever order they run in, one of
   * them sees the other. Only a container that never ran is started, since a
   * stopped one ended with its lease or was stopped by someone.
   */
  async #startOnce({ id, leaseSeconds }: Facts, found: Found): Promise<void> {
    if ((await this.#ledger.marked(id, "destroyed")) !== undefined) {
      await this.#remove(id, found);
      await this.#refuseDestroyed(id);
    }
    if (found.running || found.startedAt) return;
    if (leaseSeconds) await this.#ledger.setLeaseEnd(id, after(leaseSeconds));
    await this.#runtime.start(found.handle);
  }

  async #prepare(
    { id, workspace }: Facts,
    { handle }: Found,
    spec: EnvironmentSpec,
    shares: readonly Share[],
  ): Promise<void> {
    const failed = await this.#ledger.marked(id, "failed");
    if (failed !== undefined) throw new EnvironmentError(JSON.parse(failed));
    if ((await this.#ledger.marked(id, "ready")) !== undefined) return;

    await this.#firstCommand(handle, workspace.path);
    const written = [];
    for (const share of shares) written.push(await this.#seeShared(handle, share));
    if (written.includes("another user")) {
      await this.#runAsPerson(id, handle, workspace.mode === "inside" ? workspace.path : "");
    }
    if (spec.setup?.length) await this.#setup(id, handle, workspace.path, spec.setup);
    await this.#ledger.mark(id, "ready");
  }

  async #firstCommand(handle: string, path: string): Promise<void> {
    const { code, stderr } = await this.#runtime.run(handle, FIRST_COMMAND, [path]);
    if (code !== 0) throw providerFailed(`the first command: ${stderr.trim()}`, true);
  }

  /**
   * A runtime in a virtual machine mounts an empty folder in place of one it
   * was never given. A runtime on the host's own kernel can give what root
   * writes inside to the host's root, which the person cannot change or delete.
   */
  async #seeShared(handle: string, { field, source, path }: Share) {
    const name = `.workenv-${randomUUID()}`;
    const back = `${name}-back`;
    await writeFile(join(source, name), "");
    try {
      const script = 'test -e "$1" && : >"$2"';
      const seen = await this.#runtime.run(handle, script, [`${path}/${name}`, `${path}/${back}`]);
      const written = await stat(join(source, back)).catch(() => undefined);
      if (seen.code !== 0 || !written) {
        throw refused(`${field}.source`, "the runtime cannot see this folder");
      }
      return written.uid === process.getuid?.() || !process.getuid ? "the person" : "another user";
    } finally {
      // The person owns the folder, so they can remove what root wrote in it.
      await rm(join(source, name), { force: true });
      await rm(join(source, back), { force: true });
    }
  }

  async #runAsPerson(id: string, handle: string, workspace: string): Promise<void> {
    const user = [process.getuid?.(), process.getgid?.()].map(String);
    const added = await this.#runtime.run(handle, ADD_USER, [...user, workspace]);
    if (added.code !== 0) throw providerFailed(`adding the user: ${added.stderr.trim()}`, true);
    await this.#ledger.mark(id, "user", user.join(":"));
  }

  async #setup(id: string, handle: string, path: string, commands: readonly string[]) {
    if (!(await this.#ledger.mark(id, "setup", String(process.pid)))) {
      const holder = Number(await this.#ledger.marked(id, "setup"));
      if (alive(holder)) throw providerFailed("another process is running its setup", true);
      await this.#fail(id, { kind: "provider", message: "its setup was cut short", retry: false });
    }
    for (const command of commands) {
      const script = 'cd -- "$1" && exec /bin/sh -c "$2"';
      const { code, stderr } = await this.#runtime.run(handle, script, [path, command]);
      if (code === 0) continue;
      const message = `${command} ended with ${code}: ${stderr.trim().slice(-500)}`;
      await this.#fail(id, { kind: "spec", field: "setup", message });
    }
  }

  async #fail(id: string, failure: Failure): Promise<never> {
    await this.#ledger.mark(id, "failed", JSON.stringify(failure));
    throw new EnvironmentError(failure);
  }

  async #environment(found: Found): Promise<Environment | undefined> {
    const facts = factsOf(found);
    if (!facts) return undefined;
    const { leaseSeconds, ...given } = facts;
    const failed = await this.#ledger.marked(facts.id, "failed");
    const started = found.running || found.startedAt !== undefined;
    const ready = (await this.#ledger.marked(facts.id, "ready")) !== undefined;
    let state: Environment["state"] = "creating";
    if (failed !== undefined) state = "failed";
    else if (started && !found.running) state = "stopped";
    else if (ready) state = "ready";
    const leaseEndsAt = leaseSeconds && (await this.#ledger.leaseEnd(facts.id));
    return {
      ...given,
      state,
      ...(leaseEndsAt && { leaseEndsAt }),
      ...(failed !== undefined && { failure: JSON.parse(failed) }),
    };
  }

  async get(id: string): Promise<Environment> {
    await this.#refuseDestroyed(id);
    const found = await this.#runtime.inspect(nameOf(id));
    const environment = found && (await this.#environment(found));
    if (!environment) throw refused("id", "no such environment");
    return environment;
  }

  async list(owner: string): Promise<Environment[]> {
    const all = await this.#runtime.list(OWNER, encoded(owner));
    const listed = await Promise.all(
      all.map(async (found) => {
        const id = factsOf(found)?.id;
        if (id === undefined) return undefined;
        // Left by a create that was killed while its environment was being destroyed.
        if ((await this.#ledger.marked(id, "destroyed")) !== undefined) {
          await this.#remove(id, found);
          return undefined;
        }
        return this.#environment(found);
      }),
    );
    return listed.filter((one) => one !== undefined && one.owner === owner) as Environment[];
  }

  async destroy(id: string, owner: string): Promise<void> {
    const name = nameOf(id);
    const refuseOthers = (found: Found | undefined) => {
      if (!found) return;
      const facts = factsOf(found);
      if (facts?.id !== id || facts.owner !== owner) {
        throw refused("owner", "this environment has another owner");
      }
    };
    refuseOthers(await this.#runtime.inspect(name));
    // An id nobody used is taken too, so that a create still on its way finds it destroyed.
    const holder = await this.#ledger.claim({ id, owner, digest: "" });
    if (holder.owner !== owner) throw refused("owner", "this environment has another owner");
    await this.#ledger.mark(id, "destroyed");
    const found = await this.#runtime.inspect(name);
    refuseOthers(found);
    if (found) await this.#remove(id, found);
  }

  async #remove(id: string, { handle }: Found): Promise<void> {
    try {
      await this.#runtime.remove(handle);
    } catch (error) {
      // Another caller's removal refuses this one, and shows the container until it ends.
      for (let look = 0; look < REMOVAL_LOOKS; look++) {
        const left = await this.#runtime.inspect(nameOf(id));
        if (left?.handle !== handle) return;
        await this.#pause();
      }
      throw error;
    }
  }

  /** Starts a stopped environment again with everything in it, and its lease anew. A running one is left as it is. */
  async start(id: string, owner: string): Promise<Environment> {
    await this.#refuseDestroyed(id);
    const { found, facts } = await this.#owned(id, owner);
    if (found.running) return this.get(id);
    if ((await this.#ledger.marked(id, "ready")) === undefined) {
      throw refused("id", "this environment was never ready");
    }
    if (facts.leaseSeconds) await this.#ledger.setLeaseEnd(id, after(facts.leaseSeconds));
    try {
      await this.#runtime.start(found.handle);
      // A runtime can write the hosts file anew at each start.
      await this.#firstCommand(found.handle, facts.workspace.path);
    } catch (error) {
      await this.#refuseDestroyed(id);
      throw error;
    }
    return this.get(id);
  }

  async #owned(id: string, owner: string): Promise<{ found: Found; facts: Facts }> {
    const found = await this.#runtime.inspect(nameOf(id));
    const facts = found && factsOf(found);
    if (!facts) throw refused("id", "no such environment");
    if (facts.owner !== owner) throw refused("owner", "this environment has another owner");
    return { found, facts };
  }

  async renew(id: string, owner: string): Promise<Environment> {
    await this.#refuseDestroyed(id);
    const { found, facts } = await this.#owned(id, owner);
    if (!facts.leaseSeconds) throw refused("id", "this environment has no lease");
    const end = after(facts.leaseSeconds);
    const { code } = await this.#runtime.run(found.handle, "kill -USR1 1");
    if (code !== 0) throw refused("id", "this environment has stopped");
    await this.#ledger.setLeaseEnd(id, end);
    return this.get(id);
  }
}

const after = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function refuseUnshareable({ field, source, path }: Share): Promise<void> {
  const folder = isAbsolute(source) && (await stat(source).catch(() => undefined))?.isDirectory();
  if (!folder) throw refused(`${field}.source`, "not an existing folder, named from the root");
  // A runtime reads a mount as comma separated settings.
  if (/[,"\n]/.test(source)) throw refused(`${field}.source`, "a runtime cannot take this name");
  if (/[,"\n]/.test(path)) throw refused(`${field}.path`, "a runtime cannot take this name");
}
